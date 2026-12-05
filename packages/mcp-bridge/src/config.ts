import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface BridgeConfig {
  port: number;
  host: string;
  authToken: string;
  configPath: string;
}

export const DEFAULT_BRIDGE_PORT = 41923;
export const DEFAULT_BRIDGE_HOST = '127.0.0.1';

export function getConfigDir(): string {
  return process.env.AGY_MUSE_CONFIG_DIR || path.join(os.homedir(), '.gemini', 'antigravity-muse');
}

export function loadOrCreateBridgeConfig(): BridgeConfig {
  const dir = getConfigDir();
  const configPath = path.join(dir, 'config.json');

  let stored: Partial<{ port: number; authToken: string }> = {};
  if (fs.existsSync(configPath)) {
    try {
      stored = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch {
      stored = {};
    }
  }

  const envPort = process.env.AGY_MUSE_PORT ? Number(process.env.AGY_MUSE_PORT) : undefined;
  const port = Number.isFinite(envPort) && envPort! > 0 ? envPort! : stored.port || DEFAULT_BRIDGE_PORT;
  const authToken = process.env.AGY_MUSE_TOKEN || stored.authToken || crypto.randomBytes(24).toString('hex');

  if (!fs.existsSync(configPath) || stored.authToken !== authToken || stored.port !== port) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      configPath,
      JSON.stringify({ port, authToken }, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  }

  return {
    port,
    host: DEFAULT_BRIDGE_HOST,
    authToken,
    configPath
  };
}

export function rotateBridgeToken(): BridgeConfig {
  const current = loadOrCreateBridgeConfig();
  const nextToken = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(
    current.configPath,
    JSON.stringify({ port: current.port, authToken: nextToken }, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  );
  return { ...current, authToken: nextToken };
}
