import crypto from 'node:crypto';
import http from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  ActivityLogEntry,
  BridgeStateSnapshot,
  BrowserCommandName,
  BrowserCommandRequest,
  BrowserSummaryTab,
  ConnectedProfileInfo,
  ExtensionStatus,
  SidePanelTask,
  WireMessage
} from '@antigravity-muse/shared';
import { dispatchTaskToAntigravity, readAntigravityEnv } from './antigravity.js';
import type { BridgeConfig } from './config.js';

export interface BridgeTransport {
  sendCommand(
    command: BrowserCommandName,
    args?: Record<string, unknown>,
    timeoutMs?: number,
    profileId?: string
  ): Promise<unknown>;
  getState(): Promise<BridgeStateSnapshot>;
  setDefaultProfile(profileId: string | null): Promise<BridgeStateSnapshot>;
  updateTask(
    taskId: string,
    patch: Partial<Pick<SidePanelTask, 'status' | 'summary' | 'error'>>
  ): Promise<SidePanelTask | null>;
  close(): Promise<void>;
}

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
  ownerSocket: WebSocket | 'local';
  profileId: string;
}

interface ExtensionConnection {
  profileId: string;
  profileName: string;
  ws: WebSocket;
  status: ExtensionStatus | null;
  lastSeenAt: number;
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return origin.startsWith('chrome-extension://');
}

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return m ? m[1] : null;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export class MuseHubServer implements BridgeTransport {
  private readonly config: BridgeConfig;
  private readonly server: http.Server;
  private readonly wss: WebSocketServer;

  private readonly extensionConnections = new Map<string, ExtensionConnection>();
  private readonly tabOwnerProfile = new Map<number, string>();
  private defaultProfileId: string | null = null;

  private readonly panelSockets = new Set<WebSocket>();
  private readonly mcpSockets = new Set<WebSocket>();
  private readonly pendingCommands = new Map<string, PendingCommand>();

  private localMcpActive = false;
  private readonly pendingTasks: SidePanelTask[] = [];
  private readonly recentLogs: ActivityLogEntry[] = [];
  private actualPort: number;

  constructor(config: BridgeConfig) {
    this.config = config;
    this.actualPort = config.port;
    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });
    this.wss = new WebSocketServer({ noServer: true });
    this.server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  get port(): number {
    return this.actualPort;
  }

  setLocalMcpActive(active: boolean): void {
    this.localMcpActive = active;
    this.broadcastState();
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        this.server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.server.off('error', onError);
        const addr = this.server.address();
        if (addr && typeof addr === 'object') {
          this.actualPort = addr.port;
        }
        resolve();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListening);
      this.server.listen(this.config.port, this.config.host);
    });
  }

  async close(): Promise<void> {
    for (const [id, pending] of this.pendingCommands.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Bridge hub shutting down'));
      this.pendingCommands.delete(id);
    }
    for (const client of this.wss.clients) {
      try {
        client.close(1001, 'Hub shutting down');
      } catch {
        // ignore
      }
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => {
        this.server.close(() => resolve());
      });
    });
  }

  private getConnectedProfiles(): ExtensionConnection[] {
    return Array.from(this.extensionConnections.values()).filter(
      (c) => c.ws.readyState === WebSocket.OPEN
    );
  }

  snapshot(): BridgeStateSnapshot {
    const mcpConnected = this.localMcpActive || this.mcpSockets.size > 0;
    const conversationDispatchAvailable = readAntigravityEnv() !== null;
    const connected = this.getConnectedProfiles();
    const profiles: ConnectedProfileInfo[] = connected.map((c) => ({
      profileId: c.profileId,
      profileName: c.profileName,
      connected: true,
      isDefault: this.defaultProfileId === c.profileId,
      browsingEnabled: c.status?.browsingEnabled ?? true,
      controlledTabCount: c.status?.controlledTabs.length ?? 0,
      lastSeenAt: c.lastSeenAt,
      status: c.status
    }));

    const activeDefault =
      (this.defaultProfileId && this.extensionConnections.get(this.defaultProfileId)) ||
      connected[0] ||
      null;

    return {
      extensionConnected: connected.length > 0,
      extensionStatus: activeDefault?.status ?? null,
      defaultProfileId:
        this.defaultProfileId && connected.some((c) => c.profileId === this.defaultProfileId)
          ? this.defaultProfileId
          : null,
      profiles,
      antigravityConnected: mcpConnected,
      mcpConnected,
      conversationDispatchAvailable,
      pendingTasks: [...this.pendingTasks],
      recentLogs: [...this.recentLogs]
    };
  }

  async getState(): Promise<BridgeStateSnapshot> {
    return this.snapshot();
  }

  async setDefaultProfile(profileId: string | null): Promise<BridgeStateSnapshot> {
    if (profileId === null || profileId === '') {
      this.defaultProfileId = null;
      this.appendLog({ level: 'info', message: 'Cleared default Chrome profile pin.' });
    } else {
      const target = this.resolveProfileByIdentifier(profileId);
      this.defaultProfileId = target.profileId;
      this.appendLog({
        level: 'info',
        profileId: target.profileId,
        message: `Pinned default Chrome profile: ${target.profileName} (${target.profileId})`
      });
    }
    this.broadcastState();
    return this.snapshot();
  }

  async updateTask(
    taskId: string,
    patch: Partial<Pick<SidePanelTask, 'status' | 'summary' | 'error'>>
  ): Promise<SidePanelTask | null> {
    const task = this.pendingTasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (patch.status !== undefined) task.status = patch.status;
    if (patch.summary !== undefined) task.summary = patch.summary;
    if (patch.error !== undefined) task.error = patch.error;
    this.broadcast({ type: 'task.update', task });
    this.broadcastState();
    return task;
  }

  async submitTask(
    input: Omit<SidePanelTask, 'id' | 'createdAt' | 'status'>
  ): Promise<SidePanelTask> {
    const task: SidePanelTask = {
      ...input,
      id: `task_${crypto.randomUUID()}`,
      createdAt: Date.now(),
      status: 'pending'
    };
    this.pendingTasks.unshift(task);
    if (this.pendingTasks.length > 50) {
      this.pendingTasks.length = 50;
    }

    this.appendLog({
      level: 'info',
      message: `Queued browser task: ${task.prompt.slice(0, 90)}`,
      tabId: task.tabId,
      profileId: task.profileId
    });

    const dispatch = await dispatchTaskToAntigravity(task);
    if (dispatch.dispatched) {
      task.status = 'dispatched';
      task.conversationId = dispatch.conversationId;
      this.appendLog({
        level: 'info',
        message: `Dispatched task to Antigravity conversation ${dispatch.conversationId ?? ''}`.trim(),
        tabId: task.tabId,
        profileId: task.profileId
      });
    } else if (dispatch.error) {
      this.appendLog({
        level: 'warn',
        message: dispatch.error,
        tabId: task.tabId,
        profileId: task.profileId
      });
    }

    this.broadcast({ type: 'task.update', task });
    this.broadcastState();
    return task;
  }

  appendLog(partial: Omit<ActivityLogEntry, 'id' | 'timestamp'>): ActivityLogEntry {
    const entry: ActivityLogEntry = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      ...partial
    };
    this.recentLogs.unshift(entry);
    if (this.recentLogs.length > 100) {
      this.recentLogs.length = 100;
    }
    this.broadcast({ type: 'log.append', entry });
    return entry;
  }

  sendCommand(
    command: BrowserCommandName,
    args: Record<string, unknown> = {},
    timeoutMs = 30000,
    profileId?: string
  ): Promise<unknown> {
    const request: BrowserCommandRequest = {
      id: crypto.randomUUID(),
      command,
      args,
      ...(profileId ? { profileId } : {}),
      timeoutMs
    };
    return this.dispatchCommandToExtension(request, 'local');
  }

  private formatConnectedProfilesHint(): string {
    const connected = this.getConnectedProfiles();
    if (connected.length === 0) return 'none';
    return connected.map((c) => `${c.profileId} ("${c.profileName}")`).join(', ');
  }

  private resolveProfileByIdentifier(identifier: string): ExtensionConnection {
    const trimmed = identifier.trim();
    const connected = this.getConnectedProfiles();

    const exact = connected.find((c) => c.profileId === trimmed);
    if (exact) return exact;

    const lower = trimmed.toLowerCase();
    const byName = connected.filter((c) => c.profileName.toLowerCase() === lower);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) {
      throw new Error(
        `Multiple Chrome profiles share label "${trimmed}": ${byName
          .map((c) => c.profileId)
          .join(', ')}. Use the exact profileId.`
      );
    }

    throw new Error(
      `Chrome profile "${trimmed}" is not connected. Connected profiles: ${this.formatConnectedProfilesHint()}.`
    );
  }

  private sendToSingleConnection(
    conn: ExtensionConnection,
    request: BrowserCommandRequest,
    ownerSocket: WebSocket | 'local'
  ): Promise<unknown> {
    if (conn.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new Error(`Chrome profile "${conn.profileId}" is no longer connected.`)
      );
    }

    const timeoutMs = request.timeoutMs ?? 30000;
    const wireRequest: BrowserCommandRequest = {
      ...request,
      id: crypto.randomUUID()
    };

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(wireRequest.id);
        reject(
          new Error(
            `Browser command "${wireRequest.command}" on profile ${conn.profileId} timed out after ${timeoutMs}ms`
          )
        );
      }, timeoutMs);

      this.pendingCommands.set(wireRequest.id, {
        resolve,
        reject,
        timer,
        ownerSocket,
        profileId: conn.profileId
      });

      this.appendLog({
        level: 'action',
        command: wireRequest.command,
        profileId: conn.profileId,
        tabId: typeof wireRequest.args.tabId === 'number' ? wireRequest.args.tabId : undefined,
        message: `[${conn.profileName} · ${conn.profileId}] Executing ${wireRequest.command}`
      });

      this.sendWs(conn.ws, { type: 'command.request', request: wireRequest });
    });
  }

  private async listTabsAcrossProfiles(
    targets: ExtensionConnection[],
    request: BrowserCommandRequest,
    ownerSocket: WebSocket | 'local'
  ): Promise<{ tabs: BrowserSummaryTab[]; profiles: ConnectedProfileInfo[] }> {
    const results = await Promise.all(
      targets.map(async (conn) => {
        const res = (await this.sendToSingleConnection(
          conn,
          { ...request, command: 'list_tabs', args: {} },
          ownerSocket
        )) as { tabs?: BrowserSummaryTab[] } | BrowserSummaryTab[];
        const rawTabs = Array.isArray(res) ? res : (res?.tabs ?? []);
        const tagged = rawTabs.map((t) => {
          this.tabOwnerProfile.set(t.tabId, conn.profileId);
          return {
            ...t,
            profileId: conn.profileId,
            profileName: conn.profileName
          };
        });
        return tagged;
      })
    );
    return {
      tabs: results.flat(),
      profiles: this.snapshot().profiles
    };
  }

  private async dispatchCommandToExtension(
    request: BrowserCommandRequest,
    ownerSocket: WebSocket | 'local'
  ): Promise<unknown> {
    const connected = this.getConnectedProfiles();
    if (connected.length === 0) {
      throw new Error(
        'No Chrome extension profile is connected. Open Chrome with Antigravity Muse enabled and paired.'
      );
    }

    const explicitProfileId =
      typeof request.profileId === 'string' && request.profileId.trim()
        ? request.profileId.trim()
        : typeof request.args.profileId === 'string' && request.args.profileId.trim()
          ? request.args.profileId.trim()
          : undefined;

    if (explicitProfileId) {
      const target = this.resolveProfileByIdentifier(explicitProfileId);
      if (request.command === 'list_tabs') {
        return this.listTabsAcrossProfiles([target], request, ownerSocket);
      }
      const res = await this.sendToSingleConnection(target, request, ownerSocket);
      if (res && typeof res === 'object' && 'tabId' in res && typeof (res as { tabId?: unknown }).tabId === 'number') {
        this.tabOwnerProfile.set((res as { tabId: number }).tabId, target.profileId);
        return { ...(res as Record<string, unknown>), profileId: target.profileId, profileName: target.profileName };
      }
      return res;
    }

    if (request.command === 'list_tabs') {
      return this.listTabsAcrossProfiles(connected, request, ownerSocket);
    }

    const tabId = typeof request.args.tabId === 'number' ? request.args.tabId : undefined;
    if (tabId !== undefined) {
      let ownerId = this.tabOwnerProfile.get(tabId);
      if (!ownerId || !this.extensionConnections.has(ownerId)) {
        if (connected.length === 1) {
          ownerId = connected[0].profileId;
          this.tabOwnerProfile.set(tabId, ownerId);
        } else {
          // Discover which Chrome profile owns tabId before routing
          await this.listTabsAcrossProfiles(connected, request, ownerSocket);
          ownerId = this.tabOwnerProfile.get(tabId);
        }
      }
      if (!ownerId) {
        throw new Error(
          `Tab ${tabId} was not found in any connected Chrome profile (${this.formatConnectedProfilesHint()}).`
        );
      }
      const target = this.resolveProfileByIdentifier(ownerId);
      return this.sendToSingleConnection(target, request, ownerSocket);
    }

    if (request.command === 'finish_task') {
      const results = await Promise.all(
        connected.map((conn) => this.sendToSingleConnection(conn, request, ownerSocket))
      );
      return { ok: true, profiles: results.length };
    }

    // Commands without tabId and without profileId (e.g. open_tab)
    if (connected.length === 1) {
      const target = connected[0];
      const res = await this.sendToSingleConnection(target, request, ownerSocket);
      if (res && typeof res === 'object' && 'tabId' in res && typeof (res as { tabId?: unknown }).tabId === 'number') {
        this.tabOwnerProfile.set((res as { tabId: number }).tabId, target.profileId);
        return { ...(res as Record<string, unknown>), profileId: target.profileId, profileName: target.profileName };
      }
      return res;
    }

    if (this.defaultProfileId) {
      const defConn = this.extensionConnections.get(this.defaultProfileId);
      if (defConn && defConn.ws.readyState === WebSocket.OPEN) {
        const res = await this.sendToSingleConnection(defConn, request, ownerSocket);
        if (res && typeof res === 'object' && 'tabId' in res && typeof (res as { tabId?: unknown }).tabId === 'number') {
          this.tabOwnerProfile.set((res as { tabId: number }).tabId, defConn.profileId);
          return { ...(res as Record<string, unknown>), profileId: defConn.profileId, profileName: defConn.profileName };
        }
        return res;
      }
    }

    throw new Error(
      `Multiple Chrome profiles are connected: ${this.formatConnectedProfilesHint()}. Pass profileId (copied from the Chrome Side Panel) or pin a default profile.`
    );
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden origin' }));
      return;
    }

    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Antigravity-Muse-Client'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Vary', 'Origin');
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${this.config.host}:${this.actualPort}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      const snap = this.snapshot();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          name: 'antigravity-muse',
          version: '1.0.0',
          port: this.actualPort,
          extensionConnected: snap.extensionConnected,
          profileCount: snap.profiles.length,
          defaultProfileId: snap.defaultProfileId,
          profiles: snap.profiles.map((p) => ({
            profileId: p.profileId,
            profileName: p.profileName,
            isDefault: p.isDefault,
            controlledTabCount: p.controlledTabCount
          })),
          antigravityConnected: snap.antigravityConnected,
          mcpConnected: snap.mcpConnected,
          conversationDispatchAvailable: snap.conversationDispatchAvailable
        })
      );
      return;
    }

    if ((req.method === 'POST' || req.method === 'GET') && url.pathname === '/pair') {
      const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      const clientHeader = req.headers['x-antigravity-muse-client'];
      const hasExtOrigin = Boolean(origin && origin.startsWith('chrome-extension://'));
      const hasExtHeader = clientHeader === 'chrome-extension' && secFetchSite !== 'cross-site';
      if (!hasExtOrigin && !hasExtHeader) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Pairing endpoint is restricted to Chrome extensions' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          port: this.actualPort,
          authToken: this.config.authToken
        })
      );
      return;
    }

    const token = extractBearer(req.headers.authorization) ?? url.searchParams.get('token');
    if (token !== this.config.authToken) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(this.snapshot()));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/profiles/default') {
      try {
        const body = await readJsonBody(req);
        const profileId =
          typeof body.profileId === 'string' && body.profileId.trim()
            ? body.profileId.trim()
            : null;
        const snap = await this.setDefaultProfile(profileId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(snap));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid request' })
        );
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/tasks') {
      try {
        const body = await readJsonBody(req);
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'prompt is required' }));
          return;
        }
        const task = await this.submitTask({
          prompt,
          profileId: typeof body.profileId === 'string' ? body.profileId : undefined,
          profileName: typeof body.profileName === 'string' ? body.profileName : undefined,
          tabId: typeof body.tabId === 'number' ? body.tabId : undefined,
          tabUrl: typeof body.tabUrl === 'string' ? body.tabUrl : undefined,
          tabTitle: typeof body.tabTitle === 'string' ? body.tabTitle : undefined
        });
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ task }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid request' })
        );
      }
      return;
    }

    if (req.method === 'POST' && url.pathname.startsWith('/tasks/')) {
      const taskId = decodeURIComponent(url.pathname.slice('/tasks/'.length));
      try {
        const body = await readJsonBody(req);
        const updated = await this.updateTask(taskId, {
          status:
            typeof body.status === 'string'
              ? (body.status as SidePanelTask['status'])
              : undefined,
          summary: typeof body.summary === 'string' ? body.summary : undefined,
          error: typeof body.error === 'string' ? body.error : undefined
        });
        if (!updated) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Task not found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ task: updated }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid request' })
        );
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private handleUpgrade(
    req: http.IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer
  ): void {
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const url = new URL(req.url || '/', `http://${this.config.host}:${this.actualPort}`);
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = extractBearer(req.headers.authorization) ?? url.searchParams.get('token');
    if (token !== this.config.authToken) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const role = url.searchParams.get('role') || 'panel';
    if (role !== 'extension' && role !== 'mcp' && role !== 'panel') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const rawProfileId = url.searchParams.get('profileId')?.trim();
    const profileId =
      rawProfileId ||
      (role === 'extension' && this.extensionConnections.has('default')
        ? `legacy_${crypto.randomUUID().slice(0, 6)}`
        : 'default');
    const profileName =
      url.searchParams.get('profileName')?.trim() ||
      (rawProfileId ? profileId : 'Legacy (reload extension)');

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.onWsConnection(ws, role, profileId, profileName);
    });
  }

  private onWsConnection(
    ws: WebSocket,
    role: 'extension' | 'mcp' | 'panel',
    profileId: string,
    profileName: string
  ): void {
    let boundProfileId = profileId;

    if (role === 'extension') {
      const existing = this.extensionConnections.get(boundProfileId);
      if (existing && existing.ws !== ws) {
        try {
          existing.ws.close(1000, 'Replaced by newer extension connection for same profile');
        } catch {
          // ignore
        }
      }
      this.extensionConnections.set(boundProfileId, {
        profileId: boundProfileId,
        profileName,
        ws,
        status: existing?.status ?? null,
        lastSeenAt: Date.now()
      });
      this.appendLog({
        level: 'info',
        profileId: boundProfileId,
        message: `Chrome profile connected: ${profileName} (${boundProfileId})`
      });
      this.broadcastState();
    } else if (role === 'panel') {
      this.panelSockets.add(ws);
      this.sendWs(ws, { type: 'bridge.state', state: this.snapshot() });
    } else {
      this.mcpSockets.add(ws);
      this.sendWs(ws, { type: 'bridge.state', state: this.snapshot() });
    }

    ws.on('message', (data) => {
      let msg: WireMessage;
      try {
        msg = JSON.parse(data.toString('utf8')) as WireMessage;
      } catch {
        return;
      }
      if (role === 'extension' && msg.type === 'hello' && msg.profileId) {
        const nextId = msg.profileId.trim();
        const nextName = msg.profileName?.trim() || nextId;
        if (nextId !== boundProfileId) {
          const prev = this.extensionConnections.get(boundProfileId);
          if (prev?.ws === ws) this.extensionConnections.delete(boundProfileId);
          boundProfileId = nextId;
        }
        const curr = this.extensionConnections.get(boundProfileId);
        this.extensionConnections.set(boundProfileId, {
          profileId: boundProfileId,
          profileName: nextName,
          ws,
          status: curr?.status ?? null,
          lastSeenAt: Date.now()
        });
        this.broadcastState();
        return;
      }
      void this.onWsMessage(ws, role, boundProfileId, msg);
    });

    ws.on('close', () => {
      if (role === 'extension') {
        const curr = this.extensionConnections.get(boundProfileId);
        if (curr && curr.ws === ws) {
          this.extensionConnections.delete(boundProfileId);
          for (const [id, pending] of this.pendingCommands.entries()) {
            if (pending.profileId === boundProfileId) {
              clearTimeout(pending.timer);
              pending.reject(
                new Error(`Chrome profile "${boundProfileId}" disconnected while command was in flight`)
              );
              this.pendingCommands.delete(id);
            }
          }
          for (const [tabId, owner] of this.tabOwnerProfile.entries()) {
            if (owner === boundProfileId) {
              this.tabOwnerProfile.delete(tabId);
            }
          }
          this.appendLog({
            level: 'warn',
            profileId: boundProfileId,
            message: `Chrome profile disconnected: ${curr.profileName} (${boundProfileId})`
          });
          this.broadcastState();
        }
      } else if (role === 'panel') {
        this.panelSockets.delete(ws);
      } else if (role === 'mcp') {
        this.mcpSockets.delete(ws);
        for (const [id, pending] of this.pendingCommands.entries()) {
          if (pending.ownerSocket === ws) {
            clearTimeout(pending.timer);
            this.pendingCommands.delete(id);
          }
        }
      }
    });
  }

  private async onWsMessage(
    ws: WebSocket,
    role: 'extension' | 'mcp' | 'panel',
    profileId: string,
    msg: WireMessage
  ): Promise<void> {
    switch (msg.type) {
      case 'ping':
        if (role === 'extension') {
          const conn = this.extensionConnections.get(profileId);
          if (conn) conn.lastSeenAt = Date.now();
        }
        this.sendWs(ws, { type: 'pong', ts: msg.ts });
        return;

      case 'extension.status':
        if (role === 'extension') {
          const id = msg.status.profileId || profileId;
          const conn = this.extensionConnections.get(id);
          if (conn) {
            conn.status = msg.status;
            conn.profileName = msg.status.profileName || conn.profileName;
            conn.lastSeenAt = Date.now();
          }
          for (const tab of msg.status.controlledTabs) {
            this.tabOwnerProfile.set(tab.tabId, id);
          }
          this.broadcastState();
        }
        return;

      case 'profile.setDefault':
        await this.setDefaultProfile(msg.profileId);
        return;

      case 'takeover.event':
        if (role === 'extension') {
          this.appendLog({
            level: msg.event === 'disconnected' ? 'warn' : 'info',
            tabId: msg.tabId,
            profileId: msg.profileId ?? profileId,
            message:
              msg.event === 'paused'
                ? `User took manual control of tab ${msg.tabId}`
                : msg.event === 'resumed'
                  ? `User returned control of tab ${msg.tabId} to Antigravity`
                  : `User disconnected Antigravity from tab ${msg.tabId}`
          });
          this.broadcast(msg);
        }
        return;

      case 'command.request':
        if (role === 'mcp' || role === 'panel') {
          try {
            const result = await this.dispatchCommandToExtension(msg.request, ws);
            this.sendWs(ws, {
              type: 'command.response',
              response: { id: msg.request.id, ok: true, result }
            });
          } catch (err) {
            this.sendWs(ws, {
              type: 'command.response',
              response: {
                id: msg.request.id,
                ok: false,
                error: {
                  code: 'command_failed',
                  message: err instanceof Error ? err.message : String(err)
                }
              }
            });
          }
        }
        return;

      case 'command.response':
        if (role === 'extension') {
          const pending = this.pendingCommands.get(msg.response.id);
          if (!pending) return;
          clearTimeout(pending.timer);
          this.pendingCommands.delete(msg.response.id);
          if (msg.response.ok) {
            pending.resolve(msg.response.result);
          } else {
            const errMsg = msg.response.error?.message || 'Browser command failed';
            this.appendLog({ level: 'error', profileId, message: errMsg });
            pending.reject(new Error(errMsg));
          }
        }
        return;

      case 'task.submit':
        await this.submitTask(msg.task);
        return;

      case 'log.append':
        this.appendLog({
          level: msg.entry.level,
          message: msg.entry.message,
          tabId: msg.entry.tabId,
          profileId: msg.entry.profileId,
          command: msg.entry.command
        });
        return;
    }
  }

  private broadcastState(): void {
    this.broadcast({ type: 'bridge.state', state: this.snapshot() });
  }

  private broadcast(msg: WireMessage): void {
    for (const ws of this.panelSockets) {
      this.sendWs(ws, msg);
    }
    for (const ws of this.mcpSockets) {
      this.sendWs(ws, msg);
    }
  }

  private sendWs(ws: WebSocket, msg: WireMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}

export class WsBridgeClientTransport implements BridgeTransport {
  private readonly config: BridgeConfig;
  private readonly port: number;
  private ws: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private readonly pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private closed = false;

  constructor(config: BridgeConfig, port = config.port) {
    this.config = config;
    this.port = port;
  }

  async connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(
        `ws://${this.config.host}:${this.port}/ws?role=mcp&token=${encodeURIComponent(this.config.authToken)}`
      );

      const onOpen = () => {
        ws.off('error', onError);
        this.ws = ws;
        this.connectPromise = null;
        this.attachListeners(ws);
        resolve();
      };

      const onError = (err: Error) => {
        ws.off('open', onOpen);
        this.connectPromise = null;
        reject(err);
      };

      ws.once('open', onOpen);
      ws.once('error', onError);
    });

    return this.connectPromise;
  }

  private attachListeners(ws: WebSocket): void {
    ws.on('message', (data) => {
      let msg: WireMessage;
      try {
        msg = JSON.parse(data.toString('utf8')) as WireMessage;
      } catch {
        return;
      }
      if (msg.type === 'command.response') {
        const entry = this.pending.get(msg.response.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(msg.response.id);
        if (msg.response.ok) {
          entry.resolve(msg.response.result);
        } else {
          entry.reject(new Error(msg.response.error?.message || 'Command failed'));
        }
      }
    });

    ws.on('close', () => {
      if (this.ws === ws) this.ws = null;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Disconnected from local bridge hub'));
        this.pending.delete(id);
      }
    });
  }

  async sendCommand(
    command: BrowserCommandName,
    args: Record<string, unknown> = {},
    timeoutMs = 30000,
    profileId?: string
  ): Promise<unknown> {
    if (this.closed) throw new Error('Transport closed');
    await this.connect();

    const request: BrowserCommandRequest = {
      id: crypto.randomUUID(),
      command,
      args,
      ...(profileId ? { profileId } : {}),
      timeoutMs
    };

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        reject(new Error(`Command "${command}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(request.id, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ type: 'command.request', request } satisfies WireMessage));
    });
  }

  async getState(): Promise<BridgeStateSnapshot> {
    const res = await fetch(`http://${this.config.host}:${this.port}/state`, {
      headers: { Authorization: `Bearer ${this.config.authToken}` },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch bridge state (HTTP ${res.status})`);
    }
    return (await res.json()) as BridgeStateSnapshot;
  }

  async setDefaultProfile(profileId: string | null): Promise<BridgeStateSnapshot> {
    const res = await fetch(`http://${this.config.host}:${this.port}/profiles/default`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.authToken}`
      },
      body: JSON.stringify({ profileId }),
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Failed to set default profile (HTTP ${res.status}): ${text}`);
    }
    return (await res.json()) as BridgeStateSnapshot;
  }

  async updateTask(
    taskId: string,
    patch: Partial<Pick<SidePanelTask, 'status' | 'summary' | 'error'>>
  ): Promise<SidePanelTask | null> {
    const res = await fetch(
      `http://${this.config.host}:${this.port}/tasks/${encodeURIComponent(taskId)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.authToken}`
        },
        body: JSON.stringify(patch),
        signal: AbortSignal.timeout(5000)
      }
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Failed to update task (HTTP ${res.status})`);
    const data = (await res.json()) as { task: SidePanelTask };
    return data.task;
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Transport closed'));
      this.pending.delete(id);
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

export async function acquireBridgeTransport(config: BridgeConfig): Promise<BridgeTransport> {
  const hub = new MuseHubServer(config);
  try {
    await hub.start();
    console.error(
      `[antigravity-muse] Bridge hub listening on ws://${config.host}:${hub.port}/ws`
    );
    return hub;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EADDRINUSE') {
      throw err;
    }
    const client = new WsBridgeClientTransport(config);
    await client.connect();
    console.error(
      `[antigravity-muse] Connected to existing bridge hub on ws://${config.host}:${config.port}/ws`
    );
    return client;
  }
}
