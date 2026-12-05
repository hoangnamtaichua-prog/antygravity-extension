import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { WebSocket } from 'ws';
import {
  buildCompactAxSnapshot,
  prescreenUrl,
  type WireMessage
} from '@antigravity-muse/shared';
import type { BridgeConfig } from './config.js';
import { MuseHubServer, WsBridgeClientTransport } from './hub.js';
import { createMuseMcpServer } from './mcp.js';

function makeTempConfig(): BridgeConfig {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-muse-test-'));
  return {
    port: 0,
    host: '127.0.0.1',
    authToken: 'test-token-123456',
    configPath: path.join(dir, 'config.json')
  };
}

describe('shared safety & axtree', () => {
  it('blocks restricted schemes and blocklist patterns while permitting https', () => {
    assert.equal(prescreenUrl('chrome://settings').allowed, false);
    assert.equal(prescreenUrl('javascript:alert(1)').allowed, false);
    assert.equal(prescreenUrl('file:///C:/secret.txt').allowed, false);
    assert.equal(prescreenUrl('https://accounts.google.com/signin', ['accounts.google.com/signin']).allowed, false);
    assert.equal(prescreenUrl('https://pay.example.com/checkout', ['/checkout/']).allowed, false);
    assert.equal(prescreenUrl('https://github.com/trending').allowed, true);
  });

  it('compacts CDP AXTree nodes with element refs and coordinates', () => {
    const snapshot = buildCompactAxSnapshot({
      url: 'https://example.com',
      title: 'Example',
      viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
      nodes: [
        { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2', '3', '4'] },
        {
          nodeId: '2',
          role: { value: 'heading' },
          name: { value: 'Welcome' },
          properties: [{ name: 'level', value: { value: 1 } }]
        },
        {
          nodeId: '3',
          role: { value: 'generic' },
          ignored: true
        },
        {
          nodeId: '4',
          role: { value: 'button' },
          name: { value: 'Continue' },
          backendDOMNodeId: 42,
          properties: [{ name: 'focused', value: { value: true } }]
        }
      ],
      rectsByBackendId: new Map([[42, { x: 100, y: 200, width: 80, height: 40 }]])
    });

    assert.equal(snapshot.elements.length, 2);
    assert.equal(snapshot.elements[0].ref, 'e1');
    assert.equal(snapshot.elements[0].role, 'heading');
    assert.equal(snapshot.elements[1].ref, 'e2');
    assert.equal(snapshot.elements[1].interactive, true);
    assert.match(snapshot.textTree, /\[e2\] button "Continue" \{focused\} @\(140,220\)/);
  });
});

describe('MuseHubServer & MCP end-to-end', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn().catch(() => {});
    }
  });

  it('enforces origin & token security on HTTP and WebSocket endpoints', async () => {
    const cfg = makeTempConfig();
    const hub = new MuseHubServer(cfg);
    await hub.start();
    cleanups.push(() => hub.close());

    // Website origin must be rejected on /pair and /health
    const evilHealth = await fetch(`http://127.0.0.1:${hub.port}/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(evilHealth.status, 403);

    const evilPair = await fetch(`http://127.0.0.1:${hub.port}/pair`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(evilPair.status, 403);

    // Unmarked GET/POST without extension origin or header must be rejected
    const plainPair = await fetch(`http://127.0.0.1:${hub.port}/pair`, { method: 'POST' });
    assert.equal(plainPair.status, 403);

    // Extension header without Origin (simulates Chrome extension host_permissions fetch) is allowed
    const headerPair = await fetch(`http://127.0.0.1:${hub.port}/pair`, {
      method: 'POST',
      headers: { 'X-Antigravity-Muse-Client': 'chrome-extension' }
    });
    assert.equal(headerPair.status, 200);

    // Extension origin is allowed on /pair
    const extPair = await fetch(`http://127.0.0.1:${hub.port}/pair`, {
      method: 'POST',
      headers: {
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-Antigravity-Muse-Client': 'chrome-extension'
      }
    });
    assert.equal(extPair.status, 200);
    const pairBody = (await extPair.json()) as { port: number; authToken: string };
    assert.equal(pairBody.port, hub.port);
    assert.equal(pairBody.authToken, cfg.authToken);

    // /state without token must be 401
    const unauthState = await fetch(`http://127.0.0.1:${hub.port}/state`);
    assert.equal(unauthState.status, 401);
  });

  it('routes MCP browser_* tool calls through hub to extension and returns responses', async () => {
    const cfg = makeTempConfig();
    const hub = new MuseHubServer(cfg);
    await hub.start();
    cleanups.push(() => hub.close());

    // Connect simulated Chrome Extension
    const extWs = new WebSocket(
      `ws://127.0.0.1:${hub.port}/ws?role=extension&token=${cfg.authToken}`
    );
    await new Promise<void>((resolve) => extWs.once('open', () => resolve()));
    cleanups.push(async () => {
      extWs.close();
    });

    extWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as WireMessage;
      if (msg.type === 'command.request') {
        const { id, command, args } = msg.request;
        if (command === 'list_tabs') {
          extWs.send(
            JSON.stringify({
              type: 'command.response',
              response: {
                id,
                ok: true,
                result: { tabs: [{ tabId: 7, title: 'GitHub', url: 'https://github.com', controlled: true }] }
              }
            } satisfies WireMessage)
          );
        } else if (command === 'click') {
          extWs.send(
            JSON.stringify({
              type: 'command.response',
              response: {
                id,
                ok: true,
                result: { clicked: true, tabId: args.tabId, elementId: args.elementId }
              }
            } satisfies WireMessage)
          );
        } else if (command === 'upload_file') {
          extWs.send(
            JSON.stringify({
              type: 'command.response',
              response: {
                id,
                ok: true,
                result: {
                  uploaded: true,
                  tabId: args.tabId,
                  files: args.files,
                  selector: args.selector ?? 'input[type="file"]'
                }
              }
            } satisfies WireMessage)
          );
        }
      }
    });

    // Connect secondary WsBridgeClientTransport + MCP Server over InMemoryTransport
    const secondary = new WsBridgeClientTransport(cfg, hub.port);
    cleanups.push(() => secondary.close());

    const mcpServer = createMuseMcpServer(secondary);
    const mcpClient = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);
    cleanups.push(async () => {
      await mcpClient.close();
      await mcpServer.close();
    });

    const tools = await mcpClient.listTools();
    const toolNames = tools.tools.map((t) => t.name);
    assert.ok(toolNames.includes('browser_list_tabs'));
    assert.ok(toolNames.includes('browser_click'));
    assert.ok(toolNames.includes('browser_upload_file'));
    assert.ok(toolNames.includes('browser_request_human_takeover'));

    const listRes = await mcpClient.callTool({ name: 'browser_list_tabs', arguments: {} });
    const listText = (listRes.content as Array<{ text: string }>)[0].text;
    assert.match(listText, /https:\/\/github\.com/);

    const clickRes = await mcpClient.callTool({
      name: 'browser_click',
      arguments: { tabId: 7, elementId: 'e3' }
    });
    const clickText = (clickRes.content as Array<{ text: string }>)[0].text;
    assert.match(clickText, /"clicked": true/);

    // Test browser_upload_file with real temp file + error handling for missing file
    const tempUploadFile = path.join(path.dirname(cfg.configPath), 'sample.mp4');
    fs.writeFileSync(tempUploadFile, 'fake-mp4-data');
    const uploadRes = await mcpClient.callTool({
      name: 'browser_upload_file',
      arguments: { tabId: 7, files: [tempUploadFile], selector: 'input[name="Filedata"]' }
    });
    assert.notEqual(uploadRes.isError, true);
    const uploadText = (uploadRes.content as Array<{ text: string }>)[0].text;
    assert.match(uploadText, /"uploaded": true/);
    assert.match(uploadText, /sample\.mp4/);

    const missingRes = await mcpClient.callTool({
      name: 'browser_upload_file',
      arguments: { tabId: 7, files: [path.join(path.dirname(cfg.configPath), 'does-not-exist.mp4')] }
    });
    assert.equal(missingRes.isError, true);
    assert.match((missingRes.content as Array<{ text: string }>)[0].text, /File not found/);

    // Submit a task from Side Panel HTTP endpoint and read it from MCP
    const taskRes = await fetch(`http://127.0.0.1:${hub.port}/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.authToken}`
      },
      body: JSON.stringify({
        prompt: 'Summarize this repository',
        tabId: 7,
        tabUrl: 'https://github.com'
      })
    });
    assert.equal(taskRes.status, 201);

    const pendingRes = await mcpClient.callTool({
      name: 'browser_get_pending_tasks',
      arguments: {}
    });
    const pendingText = (pendingRes.content as Array<{ text: string }>)[0].text;
    assert.match(pendingText, /Summarize this repository/);
  });

  it('supports multiple simultaneous Chrome profiles and routes by profileId, tabId, or default pin', async () => {
    const cfg = makeTempConfig();
    const hub = new MuseHubServer(cfg);
    await hub.start();
    cleanups.push(() => hub.close());

    const wsA = new WebSocket(
      `ws://127.0.0.1:${hub.port}/ws?role=extension&token=${cfg.authToken}&profileId=agp_work11&profileName=Work`
    );
    const wsB = new WebSocket(
      `ws://127.0.0.1:${hub.port}/ws?role=extension&token=${cfg.authToken}&profileId=agp_pers22&profileName=Personal`
    );
    await Promise.all([
      new Promise<void>((r) => wsA.once('open', () => r())),
      new Promise<void>((r) => wsB.once('open', () => r()))
    ]);
    cleanups.push(async () => {
      wsA.close();
      wsB.close();
    });

    wsA.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as WireMessage;
      if (msg.type !== 'command.request') return;
      const { id, command, args } = msg.request;
      if (command === 'list_tabs') {
        wsA.send(
          JSON.stringify({
            type: 'command.response',
            response: {
              id,
              ok: true,
              result: { tabs: [{ tabId: 101, windowId: 1, title: 'Work CRM', url: 'https://crm.local', active: true, groupId: -1, controlled: false }] }
            }
          } satisfies WireMessage)
        );
      } else if (command === 'open_tab') {
        wsA.send(
          JSON.stringify({
            type: 'command.response',
            response: { id, ok: true, result: { tabId: 102, url: args.url, title: 'Opened A' } }
          } satisfies WireMessage)
        );
      }
    });

    wsB.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as WireMessage;
      if (msg.type !== 'command.request') return;
      const { id, command, args } = msg.request;
      if (command === 'list_tabs') {
        wsB.send(
          JSON.stringify({
            type: 'command.response',
            response: {
              id,
              ok: true,
              result: { tabs: [{ tabId: 201, windowId: 2, title: 'Facebook A Páo', url: 'https://facebook.com', active: true, groupId: -1, controlled: false }] }
            }
          } satisfies WireMessage)
        );
      } else if (command === 'open_tab') {
        wsB.send(
          JSON.stringify({
            type: 'command.response',
            response: { id, ok: true, result: { tabId: 202, url: args.url, title: 'Opened B' } }
          } satisfies WireMessage)
        );
      } else if (command === 'click') {
        wsB.send(
          JSON.stringify({
            type: 'command.response',
            response: { id, ok: true, result: { clicked: true, from: 'B', tabId: args.tabId } }
          } satisfies WireMessage)
        );
      }
    });

    const mcpClient = new Client({ name: 'multi-profile-test', version: '1.0.0' });
    const mcpServer = createMuseMcpServer(hub);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(st), mcpClient.connect(ct)]);
    cleanups.push(async () => {
      await mcpClient.close();
      await mcpServer.close();
    });

    // Both profiles stay connected simultaneously
    const profRes = await mcpClient.callTool({ name: 'browser_list_profiles', arguments: {} });
    const profData = JSON.parse((profRes.content as Array<{ text: string }>)[0].text) as {
      profiles: Array<{ profileId: string; profileName: string }>;
    };
    assert.equal(profData.profiles.length, 2);

    // Omitting profileId on open_tab with multiple profiles & no default must refuse cleanly
    const ambigRes = await mcpClient.callTool({
      name: 'browser_open_tab',
      arguments: { url: 'https://example.com' }
    });
    assert.equal(ambigRes.isError, true);
    assert.match((ambigRes.content as Array<{ text: string }>)[0].text, /agp_work11/);
    assert.match((ambigRes.content as Array<{ text: string }>)[0].text, /agp_pers22/);

    // Explicit profileId routes to the exact profile
    const openB = await mcpClient.callTool({
      name: 'browser_open_tab',
      arguments: { url: 'https://example.com', profileId: 'agp_pers22' }
    });
    assert.match((openB.content as Array<{ text: string }>)[0].text, /"profileId": "agp_pers22"/);

    // list_tabs aggregates both profiles and tags tabs; click on tab 201 auto-routes to B
    const tabsRes = await mcpClient.callTool({ name: 'browser_list_tabs', arguments: {} });
    const tabsText = (tabsRes.content as Array<{ text: string }>)[0].text;
    assert.match(tabsText, /agp_work11/);
    assert.match(tabsText, /agp_pers22/);

    const clickB = await mcpClient.callTool({
      name: 'browser_click',
      arguments: { tabId: 201, x: 10, y: 10 }
    });
    assert.match((clickB.content as Array<{ text: string }>)[0].text, /"from": "B"/);

    // Pinning default profile allows open_tab without profileId
    await mcpClient.callTool({
      name: 'browser_set_default_profile',
      arguments: { profileId: 'agp_work11' }
    });
    const openDefault = await mcpClient.callTool({
      name: 'browser_open_tab',
      arguments: { url: 'https://example.org' }
    });
    assert.match((openDefault.content as Array<{ text: string }>)[0].text, /"profileId": "agp_work11"/);
  });
});
