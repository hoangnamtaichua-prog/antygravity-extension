#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadOrCreateBridgeConfig } from './config.js';
import { acquireBridgeTransport, MuseHubServer } from './hub.js';
import { createMuseMcpServer } from './mcp.js';

function readArgValue(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) {
    return argv[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const config = loadOrCreateBridgeConfig();
  const transport = await acquireBridgeTransport(config);

  if (process.argv.includes('--upload-file')) {
    try {
      const tabId = Number(readArgValue(process.argv, '--tab-id'));
      if (!Number.isInteger(tabId) || tabId <= 0) {
        throw new Error('--tab-id <positive integer> is required');
      }
      const profileId = readArgValue(process.argv, '--profile-id');
      const selector = readArgValue(process.argv, '--selector');
      const indexRaw = readArgValue(process.argv, '--index');
      const index = indexRaw !== undefined ? Number(indexRaw) : undefined;
      const files: string[] = [];
      for (let i = 0; i < process.argv.length; i++) {
        if (process.argv[i] === '--file' && i + 1 < process.argv.length) {
          const abs = path.resolve(process.argv[i + 1]);
          if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
            throw new Error(`File not found: ${abs}`);
          }
          files.push(abs);
        }
      }
      if (files.length === 0) {
        throw new Error('At least one --file <path> argument is required');
      }
      const res = await transport.sendCommand(
        'upload_file',
        { tabId, files, selector, index },
        60000,
        profileId
      );
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } finally {
      await transport.close().catch(() => {});
    }
    return;
  }

  const isDaemonOnly = process.argv.includes('--daemon');
  if (isDaemonOnly) {
    console.error('[antigravity-muse] Running in standalone bridge daemon mode.');
    const shutdown = async () => {
      await transport.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    return;
  }

  if (transport instanceof MuseHubServer) {
    transport.setLocalMcpActive(true);
  }

  const mcpServer = createMuseMcpServer(transport);
  const stdio = new StdioServerTransport();
  await mcpServer.connect(stdio);
  console.error('[antigravity-muse] MCP stdio server ready.');

  const shutdown = async () => {
    await mcpServer.close().catch(() => {});
    await transport.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[antigravity-muse] Fatal error:', err);
  process.exit(1);
});
