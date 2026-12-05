import {
  DEFAULT_BLOCKLIST_PATTERNS,
  normalizeBlocklist,
  prescreenUrl,
  type BrowserCommandRequest,
  type BrowserSummaryTab,
  type CompactAxElement,
  type ControlledTabInfo,
  type ExtensionStatus,
  type TakeoverMode,
  type WireMessage
} from '@antigravity-muse/shared';
import {
  captureCompactAxTree,
  cdp,
  dispatchClick,
  dispatchInsertText,
  dispatchKeyPress,
  enableCdpDomains,
  resolveElementCenter,
  setFileInputFiles
} from './cdp.js';

interface TabSession {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  mode: TakeoverMode;
  activity: string;
  note?: string | null;
  attached: boolean;
  elements: Map<string, CompactAxElement>;
  pauseWaiters: Array<(outcome: 'resumed' | 'disconnected') => void>;
}

interface StoredSettings {
  bridgePort: number;
  authToken: string;
  browsingEnabled: boolean;
  blocklist: string[];
  profileId: string;
  profileName: string;
}

const DEFAULT_SETTINGS: StoredSettings = {
  bridgePort: 41923,
  authToken: '',
  browsingEnabled: true,
  blocklist: [...DEFAULT_BLOCKLIST_PATTERNS],
  profileId: '',
  profileName: 'Chrome Profile'
};

const KEEPALIVE_ALARM = 'agy-muse-reconnect';
const TAB_GROUP_TITLE = 'Antigravity';

const tabSessions = new Map<number, TabSession>();
let cachedSettings: StoredSettings = { ...DEFAULT_SETTINGS };
let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let antigravityGroupId: number | null = null;

function generateProfileId(): string {
  return `agp_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
}

async function loadSettings(): Promise<StoredSettings> {
  const stored = await chrome.storage.local.get([
    'bridgePort',
    'authToken',
    'browsingEnabled',
    'blocklist',
    'profileId',
    'profileName'
  ]);
  let profileId =
    typeof stored.profileId === 'string' && stored.profileId.trim()
      ? stored.profileId.trim()
      : '';
  if (!profileId) {
    profileId = generateProfileId();
    await chrome.storage.local.set({ profileId });
  }
  const profileName =
    typeof stored.profileName === 'string' && stored.profileName.trim()
      ? stored.profileName.trim()
      : DEFAULT_SETTINGS.profileName;

  cachedSettings = {
    bridgePort:
      typeof stored.bridgePort === 'number' && stored.bridgePort > 0
        ? stored.bridgePort
        : DEFAULT_SETTINGS.bridgePort,
    authToken: typeof stored.authToken === 'string' ? stored.authToken : '',
    browsingEnabled:
      typeof stored.browsingEnabled === 'boolean'
        ? stored.browsingEnabled
        : DEFAULT_SETTINGS.browsingEnabled,
    blocklist: Array.isArray(stored.blocklist)
      ? normalizeBlocklist(stored.blocklist.map(String))
      : [...DEFAULT_SETTINGS.blocklist],
    profileId,
    profileName
  };
  return cachedSettings;
}

async function ensureOffscreenDocument(): Promise<void> {
  try {
    const existing = await chrome.offscreen.hasDocument();
    if (!existing) {
      await chrome.offscreen.createDocument({
        url: 'offscreen/index.html',
        reasons: [chrome.offscreen.Reason.BLOBS],
        justification: 'Keep Antigravity WebSocket bridge connected during active browser tasks.'
      });
    }
  } catch {
    // Ignore if already exists or unavailable
  }
}

async function tryAutoPair(forceRefresh = false): Promise<StoredSettings> {
  const settings = await loadSettings();
  if (settings.authToken && !forceRefresh) return settings;

  try {
    const res = await fetch(`http://127.0.0.1:${settings.bridgePort}/pair`, {
      method: 'POST',
      headers: {
        'X-Antigravity-Muse-Client': 'chrome-extension'
      },
      signal: AbortSignal.timeout(2500)
    });
    if (res.ok) {
      const data = (await res.json()) as { port: number; authToken: string };
      if (data.authToken) {
        await chrome.storage.local.set({
          bridgePort: data.port || settings.bridgePort,
          authToken: data.authToken
        });
        return await loadSettings();
      }
    }
  } catch {
    // Bridge may not be running yet
  }
  return settings;
}

function buildExtensionStatus(): ExtensionStatus {
  const controlledTabs: ControlledTabInfo[] = Array.from(tabSessions.values()).map((s) => ({
    tabId: s.tabId,
    windowId: s.windowId,
    title: s.title,
    url: s.url,
    active: false,
    groupId: antigravityGroupId ?? -1,
    mode: s.mode,
    activity: s.activity,
    note: s.note,
    profileId: cachedSettings.profileId,
    profileName: cachedSettings.profileName
  }));

  return {
    extensionId: chrome.runtime.id,
    profileId: cachedSettings.profileId,
    profileName: cachedSettings.profileName,
    version: chrome.runtime.getManifest().version,
    browsingEnabled: cachedSettings.browsingEnabled,
    groupId: antigravityGroupId,
    controlledTabs,
    blocklist: cachedSettings.blocklist,
    updatedAt: Date.now()
  };
}

async function syncStatus(): Promise<void> {
  const status = buildExtensionStatus();
  await chrome.storage.session.set({ 'agy.status': status });
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'extension.status', status } satisfies WireMessage));
  }
}

async function connectBridge(forceRefreshToken = false): Promise<void> {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const settings = await tryAutoPair(forceRefreshToken);
  if (!settings.authToken) {
    scheduleReconnect(3000);
    return;
  }

  await ensureOffscreenDocument();

  const url = `ws://127.0.0.1:${settings.bridgePort}/ws?role=extension&token=${encodeURIComponent(
    settings.authToken
  )}&profileId=${encodeURIComponent(settings.profileId)}&profileName=${encodeURIComponent(
    settings.profileName
  )}`;

  try {
    const socket = new WebSocket(url);
    ws = socket;
    let opened = false;

    socket.addEventListener('open', () => {
      if (ws !== socket) return;
      opened = true;
      reconnectAttempt = 0;
      socket.send(
        JSON.stringify({
          type: 'hello',
          role: 'extension',
          version: chrome.runtime.getManifest().version,
          extensionId: chrome.runtime.id,
          profileId: settings.profileId,
          profileName: settings.profileName
        } satisfies WireMessage)
      );
      void syncStatus();
    });

    socket.addEventListener('message', (event) => {
      if (ws !== socket) return;
      let msg: WireMessage;
      try {
        msg = JSON.parse(String(event.data)) as WireMessage;
      } catch {
        return;
      }
      if (msg.type === 'command.request') {
        void handleBridgeCommand(msg.request);
      } else if (msg.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', ts: msg.ts } satisfies WireMessage));
      }
    });

    socket.addEventListener('close', () => {
      if (ws === socket) {
        ws = null;
        scheduleReconnect(undefined, !opened);
      }
    });

    socket.addEventListener('error', () => {
      if (ws === socket) {
        try {
          socket.close();
        } catch {
          // ignore
        }
      }
    });
  } catch {
    scheduleReconnect(undefined, true);
  }
}

function scheduleReconnect(delayMs?: number, refreshToken = false): void {
  if (reconnectTimer !== null) return;
  const backoff =
    delayMs ?? Math.min(30000, 3000 * Math.pow(2, Math.min(reconnectAttempt, 4)));
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectBridge(refreshToken);
  }, backoff);
}

async function ensureTabGroup(tabId: number, windowId: number): Promise<number> {
  if (antigravityGroupId !== null) {
    try {
      const group = await chrome.tabGroups.get(antigravityGroupId);
      if (group.windowId === windowId) {
        await chrome.tabs.group({ groupId: antigravityGroupId, tabIds: [tabId] });
        return antigravityGroupId;
      }
    } catch {
      antigravityGroupId = null;
    }
  }

  const groups = await chrome.tabGroups.query({ windowId, title: TAB_GROUP_TITLE });
  if (groups.length > 0) {
    antigravityGroupId = groups[0].id;
    await chrome.tabs.group({ groupId: antigravityGroupId, tabIds: [tabId] });
    return antigravityGroupId;
  }

  const createdId = await chrome.tabs.group({
    tabIds: [tabId],
    createProperties: { windowId }
  });
  await chrome.tabGroups.update(createdId, {
    title: TAB_GROUP_TITLE,
    color: 'blue',
    collapsed: false
  });
  antigravityGroupId = createdId;
  return createdId;
}

async function injectOverlay(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['overlay.js']
    });
  } catch {
    // Restricted page or mid-navigation; will retry on navigation commit
  }
}

async function pushOverlayState(session: TabSession): Promise<void> {
  try {
    await chrome.tabs.sendMessage(session.tabId, {
      type: 'overlay.apply',
      state: {
        mode: session.mode,
        activity: session.activity,
        note: session.note ?? null,
        agentName: 'Antigravity'
      }
    });
  } catch {
    await injectOverlay(session.tabId);
    try {
      await chrome.tabs.sendMessage(session.tabId, {
        type: 'overlay.apply',
        state: {
          mode: session.mode,
          activity: session.activity,
          note: session.note ?? null,
          agentName: 'Antigravity'
        }
      });
    } catch {
      // ignore if still loading
    }
  }
}

async function sendPointerToOverlay(
  tabId: number,
  kind: 'move' | 'down' | 'up',
  x: number,
  y: number
): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'overlay.pointer',
      pointer: { kind, x, y }
    });
  } catch {
    // ignore
  }
}

async function withOverlayDisarmed<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'overlay.agentBusy', active: true });
  } catch {
    // ignore if overlay not yet ready
  }
  try {
    return await fn();
  } finally {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'overlay.agentBusy', active: false });
    } catch {
      // ignore
    }
  }
}

async function ensureControlledTab(tabId: number, activity = 'Working...'): Promise<TabSession> {
  await loadSettings();
  if (!cachedSettings.browsingEnabled) {
    throw new Error('Browser control is paused in Antigravity side panel.');
  }

  const tab = await chrome.tabs.get(tabId);
  if (!tab.id || tab.windowId === undefined) {
    throw new Error(`Tab ${tabId} not found.`);
  }

  if (tab.url) {
    const check = prescreenUrl(tab.url, cachedSettings.blocklist);
    if (!check.allowed) {
      throw new Error(check.reason || 'Tab URL is blocked by safety policy.');
    }
  }

  let session = tabSessions.get(tabId);
  if (!session) {
    session = {
      tabId,
      windowId: tab.windowId,
      title: tab.title || '',
      url: tab.url || '',
      mode: 'working',
      activity,
      attached: false,
      elements: new Map(),
      pauseWaiters: []
    };
    tabSessions.set(tabId, session);
  } else {
    session.windowId = tab.windowId;
    session.title = tab.title || session.title;
    session.url = tab.url || session.url;
  }

  if (session.mode === 'control') {
    throw new Error(
      `Tab ${tabId} is currently paused because the user took control. Ask the user to click Done or wait via browser_request_human_takeover.`
    );
  }

  if (!session.attached) {
    await chrome.debugger.attach({ tabId }, '1.3');
    session.attached = true;
    await enableCdpDomains(tabId);
  }

  await ensureTabGroup(tabId, tab.windowId);
  session.mode = 'working';
  session.activity = activity;
  session.note = null;
  await injectOverlay(tabId);
  await pushOverlayState(session);
  await syncStatus();
  return session;
}

async function disconnectTab(tabId: number): Promise<void> {
  const session = tabSessions.get(tabId);
  if (!session) return;

  for (const waiter of session.pauseWaiters.splice(0)) {
    waiter('disconnected');
  }

  tabSessions.delete(tabId);

  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'overlay.apply',
      state: { mode: 'hidden', activity: '' }
    });
  } catch {
    // ignore
  }

  if (session.attached) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // ignore if already detached
    }
  }

  try {
    await chrome.tabs.ungroup([tabId]);
  } catch {
    // ignore
  }

  await syncStatus();
}

async function waitForTabLoad(tabId: number, timeoutMs = 15000): Promise<void> {
  const current = await chrome.tabs.get(tabId).catch(() => null);
  if (current?.status === 'complete') return;

  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    }, timeoutMs);

    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function handleBridgeCommand(request: BrowserCommandRequest): Promise<void> {
  const sendResponse = (ok: boolean, result?: unknown, error?: { code: string; message: string }) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'command.response',
        response: { id: request.id, ok, result, error }
      } satisfies WireMessage)
    );
  };

  try {
    const result = await executeCommand(request);
    sendResponse(true, result);
  } catch (err) {
    sendResponse(false, undefined, {
      code: 'execution_error',
      message: err instanceof Error ? err.message : String(err)
    });
  }
}

async function executeCommand(request: BrowserCommandRequest): Promise<unknown> {
  const args = request.args || {};

  switch (request.command) {
    case 'list_tabs': {
      const tabs = await chrome.tabs.query({});
      const out: BrowserSummaryTab[] = tabs
        .filter((t): t is chrome.tabs.Tab & { id: number; windowId: number } => t.id !== undefined)
        .map((t) => ({
          tabId: t.id,
          windowId: t.windowId,
          title: t.title || '',
          url: t.url || '',
          active: Boolean(t.active),
          groupId: t.groupId ?? -1,
          controlled: tabSessions.has(t.id)
        }));
      return { tabs: out };
    }

    case 'open_tab': {
      await loadSettings();
      if (!cachedSettings.browsingEnabled) {
        throw new Error('Browser control is paused in Antigravity side panel.');
      }
      const url = String(args.url || '');
      const check = prescreenUrl(url, cachedSettings.blocklist);
      if (!check.allowed) {
        throw new Error(check.reason || 'URL blocked by safety policy.');
      }
      const tab = await chrome.tabs.create({
        url,
        active: args.active !== false
      });
      if (!tab.id) throw new Error('Failed to create tab');
      await waitForTabLoad(tab.id, 15000);
      await ensureControlledTab(tab.id, `Opened ${new URL(url).hostname}`);
      const updated = await chrome.tabs.get(tab.id);
      return { tabId: tab.id, url: updated.url, title: updated.title };
    }

    case 'activate_tab': {
      const tabId = Number(args.tabId);
      const tab = await chrome.tabs.update(tabId, { active: true });
      if (tab?.windowId !== undefined) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return { tabId, active: true };
    }

    case 'navigate': {
      const tabId = Number(args.tabId);
      const url = String(args.url || '');
      await loadSettings();
      const check = prescreenUrl(url, cachedSettings.blocklist);
      if (!check.allowed) {
        throw new Error(check.reason || 'URL blocked by safety policy.');
      }
      const session = await ensureControlledTab(tabId, `Navigating to ${new URL(url).hostname}`);
      await cdp(tabId, 'Page.navigate', { url });
      await waitForTabLoad(tabId, 15000);
      await injectOverlay(tabId);
      await pushOverlayState(session);
      const tab = await chrome.tabs.get(tabId);
      session.url = tab.url || url;
      session.title = tab.title || '';
      await syncStatus();
      return { tabId, url: session.url, title: session.title };
    }

    case 'go_back': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Going back');
      await chrome.tabs.goBack(tabId);
      await waitForTabLoad(tabId, 10000);
      await injectOverlay(tabId);
      await pushOverlayState(session);
      return { tabId, ok: true };
    }

    case 'go_forward': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Going forward');
      await chrome.tabs.goForward(tabId);
      await waitForTabLoad(tabId, 10000);
      await injectOverlay(tabId);
      await pushOverlayState(session);
      return { tabId, ok: true };
    }

    case 'reload': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Reloading page');
      await cdp(tabId, 'Page.reload', { ignoreCache: Boolean(args.ignoreCache) });
      await waitForTabLoad(tabId, 15000);
      await injectOverlay(tabId);
      await pushOverlayState(session);
      return { tabId, ok: true };
    }

    case 'get_ax_tree': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Reading page structure');
      const { snapshot, elementMap } = await captureCompactAxTree(tabId, {
        interactiveOnly: Boolean(args.interactiveOnly),
        maxNodes: typeof args.maxNodes === 'number' ? args.maxNodes : 250
      });
      session.elements = elementMap;
      session.url = snapshot.url;
      session.title = snapshot.title;
      await syncStatus();
      return snapshot;
    }

    case 'screenshot': {
      const tabId = Number(args.tabId);
      await ensureControlledTab(tabId, 'Capturing screenshot');
      const format = args.format === 'png' ? 'png' : 'jpeg';
      const quality = typeof args.quality === 'number' ? args.quality : 75;
      const fullPage = Boolean(args.fullPage);

      let clip: Record<string, unknown> | undefined;
      if (fullPage) {
        const metrics = await cdp<{
          contentSize?: { width: number; height: number };
        }>(tabId, 'Page.getLayoutMetrics');
        if (metrics.contentSize) {
          clip = {
            x: 0,
            y: 0,
            width: metrics.contentSize.width,
            height: Math.min(metrics.contentSize.height, 8000),
            scale: 1
          };
        }
      }

      const shot = await cdp<{ data: string }>(tabId, 'Page.captureScreenshot', {
        format,
        ...(format === 'jpeg' ? { quality } : {}),
        ...(clip ? { clip, captureBeyondViewport: true } : {})
      });
      return {
        data: shot.data,
        mimeType: format === 'png' ? 'image/png' : 'image/jpeg'
      };
    }

    case 'click': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Clicking element');
      const coords = await resolveCoords(tabId, session, args);
      await sendPointerToOverlay(tabId, 'move', coords.x, coords.y);
      await new Promise((r) => setTimeout(r, 90));
      await withOverlayDisarmed(tabId, async () => {
        await sendPointerToOverlay(tabId, 'down', coords.x, coords.y);
        await dispatchClick(
          tabId,
          coords.x,
          coords.y,
          (args.button as 'left' | 'right' | 'middle') ?? 'left',
          typeof args.clickCount === 'number' ? args.clickCount : 1
        );
        await sendPointerToOverlay(tabId, 'up', coords.x, coords.y);
      });
      return { clicked: true, tabId, x: Math.round(coords.x), y: Math.round(coords.y) };
    }

    case 'hover': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Moving pointer');
      const coords = await resolveCoords(tabId, session, args);
      await sendPointerToOverlay(tabId, 'move', coords.x, coords.y);
      await withOverlayDisarmed(tabId, async () => {
        await cdp(tabId, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: coords.x,
          y: coords.y
        });
      });
      return { hovered: true, tabId, x: Math.round(coords.x), y: Math.round(coords.y) };
    }

    case 'type': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Typing text');
      const text = String(args.text ?? '');
      await withOverlayDisarmed(tabId, async () => {
        if (typeof args.elementId === 'string') {
          const coords = await resolveCoords(tabId, session, args);
          await sendPointerToOverlay(tabId, 'move', coords.x, coords.y);
          await sendPointerToOverlay(tabId, 'down', coords.x, coords.y);
          await dispatchClick(tabId, coords.x, coords.y);
          await sendPointerToOverlay(tabId, 'up', coords.x, coords.y);
        }
        if (args.clearFirst) {
          await dispatchKeyPress(tabId, 'a', ['Control']);
          await dispatchKeyPress(tabId, 'Backspace');
        }
        if (text.length > 0) {
          await dispatchInsertText(tabId, text);
        }
        if (args.submit) {
          await dispatchKeyPress(tabId, 'Enter');
        }
      });
      return { typed: true, tabId, length: text.length };
    }

    case 'press_key': {
      const tabId = Number(args.tabId);
      await ensureControlledTab(tabId, `Pressing ${String(args.key)}`);
      await dispatchKeyPress(
        tabId,
        String(args.key),
        Array.isArray(args.modifiers)
          ? (args.modifiers as Array<'Alt' | 'Control' | 'Meta' | 'Shift'>)
          : []
      );
      return { pressed: true, tabId, key: args.key };
    }

    case 'scroll': {
      const tabId = Number(args.tabId);
      await ensureControlledTab(tabId, 'Scrolling page');
      const amount = typeof args.amount === 'number' ? args.amount : 500;
      const dir = String(args.direction || 'down');
      let deltaX = typeof args.deltaX === 'number' ? args.deltaX : 0;
      let deltaY = typeof args.deltaY === 'number' ? args.deltaY : 0;
      if (deltaX === 0 && deltaY === 0) {
        if (dir === 'down') deltaY = amount;
        else if (dir === 'up') deltaY = -amount;
        else if (dir === 'right') deltaX = amount;
        else if (dir === 'left') deltaX = -amount;
      }
      await cdp(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: typeof args.x === 'number' ? args.x : 400,
        y: typeof args.y === 'number' ? args.y : 400,
        deltaX,
        deltaY
      });
      return { scrolled: true, tabId, deltaX, deltaY };
    }

    case 'select_option': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Selecting option');
      const elementId = String(args.elementId || '');
      const value = String(args.value ?? '');
      const el = session.elements.get(elementId);
      if (!el || el.backendDOMNodeId === undefined) {
        throw new Error(`Element "${elementId}" not found. Run browser_get_ax_tree first.`);
      }
      const resolved = await cdp<{ object?: { objectId?: string } }>(tabId, 'DOM.resolveNode', {
        backendNodeId: el.backendDOMNodeId
      });
      const objectId = resolved.object?.objectId;
      if (!objectId) throw new Error(`Could not resolve DOM node for "${elementId}".`);
      await cdp(tabId, 'Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: `function(val) {
          this.value = val;
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
        }`,
        arguments: [{ value }]
      });
      return { selected: true, tabId, elementId, value };
    }

    case 'upload_file': {
      const tabId = Number(args.tabId);
      const session = await ensureControlledTab(tabId, 'Uploading file(s)');
      const files = Array.isArray(args.files)
        ? args.files.map((f) => String(f)).filter((f) => f.trim().length > 0)
        : [];
      if (files.length === 0) {
        throw new Error('files must be a non-empty array of local file paths.');
      }

      let backendDOMNodeId: number | undefined;
      if (typeof args.elementId === 'string' && args.elementId.trim()) {
        const el = session.elements.get(args.elementId.trim());
        if (!el || el.backendDOMNodeId === undefined) {
          throw new Error(
            `Element "${args.elementId}" not found in tab ${tabId}. Call browser_get_ax_tree first.`
          );
        }
        backendDOMNodeId = el.backendDOMNodeId;
      }

      const selector = typeof args.selector === 'string' ? args.selector : undefined;
      const index = typeof args.index === 'number' ? args.index : undefined;

      return await setFileInputFiles(tabId, files, {
        backendDOMNodeId,
        selector,
        index
      });
    }

    case 'wait_for': {
      const tabId = Number(args.tabId);
      await ensureControlledTab(tabId, 'Waiting for page state');
      const timeoutMs = typeof args.timeoutMs === 'number' ? args.timeoutMs : 10000;
      const text = typeof args.text === 'string' ? args.text : null;
      const selector = typeof args.selector === 'string' ? args.selector : null;
      const start = Date.now();

      while (Date.now() - start < timeoutMs) {
        const res = await cdp<{ result?: { value?: boolean } }>(tabId, 'Runtime.evaluate', {
          expression: `(() => {
            const sel = ${JSON.stringify(selector)};
            const txt = ${JSON.stringify(text)};
            if (sel && !document.querySelector(sel)) return false;
            if (txt && !(document.body?.innerText || '').includes(txt)) return false;
            return true;
          })()`,
          returnByValue: true
        });
        if (res.result?.value) {
          return { matched: true, elapsedMs: Date.now() - start };
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
    }

    case 'evaluate': {
      const tabId = Number(args.tabId);
      await ensureControlledTab(tabId, 'Inspecting page');
      const expression = String(args.expression || '');
      const res = await cdp<{
        result?: { value?: unknown; description?: string };
        exceptionDetails?: { text?: string };
      }>(tabId, 'Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text || 'Evaluation threw an exception');
      }
      return { value: res.result?.value ?? res.result?.description ?? null };
    }

    case 'request_human_takeover': {
      const tabId = Number(args.tabId);
      const reason = String(args.reason || 'Please complete this step and click Done.');
      const timeoutMs = typeof args.timeoutMs === 'number' ? args.timeoutMs : 300000;

      const session = await ensureControlledTab(tabId, reason);
      session.mode = 'control';
      session.note = reason;
      await chrome.tabs.update(tabId, { active: true });
      if (session.windowId) {
        await chrome.windows.update(session.windowId, { focused: true }).catch(() => {});
      }
      await pushOverlayState(session);
      await syncStatus();

      const outcome = await new Promise<'resumed' | 'disconnected'>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = session.pauseWaiters.indexOf(onResume);
          if (idx >= 0) session.pauseWaiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for user takeover (${timeoutMs}ms)`));
        }, timeoutMs);

        const onResume = (result: 'resumed' | 'disconnected') => {
          clearTimeout(timer);
          resolve(result);
        };
        session.pauseWaiters.push(onResume);
      });

      if (outcome === 'disconnected') {
        throw new Error('User disconnected Antigravity from this tab.');
      }
      return { resumed: true, tabId };
    }

    case 'finish_task': {
      const summary = String(args.summary || 'Task completed');
      const targetTabId = typeof args.tabId === 'number' ? args.tabId : null;
      const targets = targetTabId !== null
        ? [tabSessions.get(targetTabId)].filter((s): s is TabSession => Boolean(s))
        : Array.from(tabSessions.values());

      for (const session of targets) {
        session.mode = 'finished';
        session.activity = summary;
        session.note = null;
        await pushOverlayState(session);
      }
      await syncStatus();
      return { ok: true, count: targets.length };
    }

    case 'disconnect_tab': {
      const tabId = Number(args.tabId);
      await disconnectTab(tabId);
      return { disconnected: true, tabId };
    }

    case 'close_tab': {
      const tabId = Number(args.tabId);
      await disconnectTab(tabId);
      await chrome.tabs.remove(tabId);
      return { closed: true, tabId };
    }
  }
}

async function resolveCoords(
  tabId: number,
  session: TabSession,
  args: Record<string, unknown>
): Promise<{ x: number; y: number }> {
  if (typeof args.elementId === 'string') {
    const el = session.elements.get(args.elementId);
    if (!el) {
      throw new Error(
        `Element "${args.elementId}" not found in tab ${tabId}. Call browser_get_ax_tree first.`
      );
    }
    return resolveElementCenter(tabId, el);
  }
  if (typeof args.x === 'number' && typeof args.y === 'number') {
    return { x: args.x, y: args.y };
  }
  throw new Error('Either elementId or (x, y) coordinates must be provided.');
}

// --- Top-level synchronous MV3 event listeners ---

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'ask-antigravity',
      title: chrome.i18n.getMessage('menuAskAntigravity') || 'Ask Antigravity about this page',
      contexts: ['page', 'selection']
    });
  });
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  await connectBridge();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  await connectBridge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    void connectBridge();
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'ask-antigravity') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.windowId !== undefined) {
      await chrome.storage.session.set({
        'agy.panelAttachTab': {
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
          ts: Date.now()
        }
      });
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'ask-antigravity' && tab?.windowId !== undefined) {
    await chrome.storage.session.set({
      'agy.panelAttachTab': {
        tabId: tab.id,
        title: tab.title || '',
        url: tab.url || '',
        selectionText: info.selectionText || '',
        ts: Date.now()
      }
    });
    await chrome.sidePanel.open({ windowId: tab.windowId });
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const session = tabSessions.get(tabId);
  if (!session) return;

  if (changeInfo.title) session.title = changeInfo.title;
  if (changeInfo.url) session.url = changeInfo.url;

  // User dragged tab out of Antigravity group -> revoke control!
  if (
    changeInfo.groupId !== undefined &&
    antigravityGroupId !== null &&
    changeInfo.groupId !== antigravityGroupId
  ) {
    void disconnectTab(tabId);
    return;
  }

  if (changeInfo.status === 'complete') {
    void (async () => {
      await injectOverlay(tabId);
      await pushOverlayState(session);
      await syncStatus();
    })();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabSessions.has(tabId)) {
    const session = tabSessions.get(tabId)!;
    for (const waiter of session.pauseWaiters.splice(0)) {
      waiter('disconnected');
    }
    tabSessions.delete(tabId);
    void syncStatus();
  }
});

chrome.debugger.onDetach.addListener((source, reason) => {
  const tabId = source.tabId;
  if (tabId === undefined) return;
  const session = tabSessions.get(tabId);
  if (!session) return;

  session.attached = false;
  if (reason === 'canceled_by_user') {
    void chrome.windows.create({
      url: chrome.runtime.getURL(`confirm/index.html?tabId=${tabId}`),
      type: 'popup',
      width: 380,
      height: 240,
      focused: true
    });
  } else {
    void disconnectTab(tabId);
  }
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  const msg = message as Record<string, unknown>;

  if (msg.type === 'overlay.event') {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;
    const session = tabSessions.get(tabId);
    const event = msg.event;

    if (event === 'openPanel' && sender.tab?.windowId !== undefined) {
      void chrome.sidePanel.open({ windowId: sender.tab.windowId });
      return false;
    }

    if (!session) return false;

    if (event === 'takeControl') {
      session.mode = 'control';
      session.activity = 'Paused';
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'takeover.event', tabId, event: 'paused' } satisfies WireMessage));
      }
      void syncStatus();
    } else if (event === 'done') {
      session.mode = 'working';
      session.activity = 'Resumed';
      session.note = null;
      for (const waiter of session.pauseWaiters.splice(0)) {
        waiter('resumed');
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'takeover.event', tabId, event: 'resumed' } satisfies WireMessage));
      }
      void pushOverlayState(session).then(() => syncStatus());
    } else if (event === 'disconnect') {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({ type: 'takeover.event', tabId, event: 'disconnected' } satisfies WireMessage)
        );
      }
      void disconnectTab(tabId);
    }
    return false;
  }

  if (msg.type === 'panel.command') {
    (async () => {
      if (msg.action === 'reconnect') {
        await loadSettings();
        if (ws) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          ws = null;
        }
        await connectBridge();
        sendResponse({ ok: true });
      } else if (msg.action === 'setBrowsingEnabled') {
        const enabled = Boolean(msg.enabled);
        await chrome.storage.local.set({ browsingEnabled: enabled });
        await loadSettings();
        if (!enabled) {
          for (const tabId of Array.from(tabSessions.keys())) {
            await disconnectTab(tabId);
          }
        }
        await syncStatus();
        sendResponse({ ok: true });
      } else if (msg.action === 'disconnectTab' && typeof msg.tabId === 'number') {
        await disconnectTab(msg.tabId);
        sendResponse({ ok: true });
      } else if (msg.action === 'resumeTab' && typeof msg.tabId === 'number') {
        const session = tabSessions.get(msg.tabId);
        if (session) {
          session.mode = 'working';
          session.activity = 'Resumed';
          session.note = null;
          for (const waiter of session.pauseWaiters.splice(0)) {
            waiter('resumed');
          }
          await pushOverlayState(session);
          await syncStatus();
        }
        sendResponse({ ok: true });
      } else if (msg.action === 'getStatus') {
        await loadSettings();
        sendResponse({
          ok: true,
          connected: ws !== null && ws.readyState === WebSocket.OPEN,
          status: buildExtensionStatus()
        });
      } else if (msg.action === 'updateProfileName' && typeof msg.profileName === 'string') {
        const cleaned = msg.profileName.trim() || DEFAULT_SETTINGS.profileName;
        await chrome.storage.local.set({ profileName: cleaned });
        await loadSettings();
        await syncStatus();
        sendResponse({ ok: true, profileId: cachedSettings.profileId, profileName: cleaned });
      } else if (msg.action === 'setDefaultProfile') {
        await loadSettings();
        const targetId = msg.clear ? null : cachedSettings.profileId;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'profile.setDefault',
              profileId: targetId
            } satisfies WireMessage)
          );
        }
        sendResponse({ ok: true, profileId: targetId });
      }
    })();
    return true;
  }

  if (msg.type === 'confirm.decision' && typeof msg.tabId === 'number') {
    (async () => {
      const tabId = msg.tabId as number;
      if (msg.decision === 'keep') {
        const session = tabSessions.get(tabId);
        if (session) {
          await chrome.debugger.attach({ tabId }, '1.3');
          session.attached = true;
          await enableCdpDomains(tabId);
          await pushOverlayState(session);
        }
      } else {
        await disconnectTab(tabId);
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'offscreen.heartbeat') {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      void connectBridge();
    } else {
      ws.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies WireMessage));
    }
    return false;
  }

  return false;
});

void connectBridge();
