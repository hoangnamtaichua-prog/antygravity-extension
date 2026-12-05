import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const srcPluginDir = path.join(repoRoot, 'plugin');
const mcpEntry = path.join(repoRoot, 'packages', 'mcp-bridge', 'dist', 'index.js').replace(/\\/g, '/');
const dstPluginDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-muse');

if (!fs.existsSync(mcpEntry)) {
  console.error(`Missing built MCP bridge at: ${mcpEntry}`);
  console.error('Run "npm run build" first.');
  process.exit(1);
}

fs.mkdirSync(dstPluginDir, { recursive: true });
fs.cpSync(srcPluginDir, dstPluginDir, { recursive: true });

const mcpConfig = {
  mcpServers: {
    'antigravity-muse': {
      command: 'node',
      args: [mcpEntry]
    }
  }
};

fs.writeFileSync(
  path.join(dstPluginDir, 'mcp_config.json'),
  `${JSON.stringify(mcpConfig, null, 2)}\n`,
  'utf8'
);

console.log(`Installed Antigravity plugin to: ${dstPluginDir}`);
console.log(`Configured MCP entrypoint: ${mcpEntry}`);
