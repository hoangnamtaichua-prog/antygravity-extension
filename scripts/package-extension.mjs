import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const repoRoot = path.resolve(import.meta.dirname, '..');
const extRoot = path.join(repoRoot, 'packages', 'chrome-extension');
const publicDir = path.join(extRoot, 'public');
const releaseDir = path.join(repoRoot, 'release');
const stageDir = path.join(releaseDir, 'antigravity-extension');
const zipPath = path.join(releaseDir, 'antigravity-extension.zip');

fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
fs.cpSync(publicDir, stageDir, { recursive: true });
fs.copyFileSync(
  path.join(extRoot, 'src', 'sidepanel', 'sidepanel.css'),
  path.join(stageDir, 'sidepanel', 'sidepanel.css')
);
const licensePath = path.join(repoRoot, 'LICENSE');
if (fs.existsSync(licensePath)) {
  fs.copyFileSync(licensePath, path.join(stageDir, 'LICENSE'));
}

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(extRoot, 'src', 'background.ts')],
    bundle: true,
    minify: true,
    legalComments: 'none',
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(stageDir, 'background.js'),
    sourcemap: false
  }),
  esbuild.build({
    entryPoints: [path.join(extRoot, 'src', 'overlay.ts')],
    bundle: true,
    minify: true,
    legalComments: 'none',
    format: 'iife',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(stageDir, 'overlay.js'),
    sourcemap: false
  }),
  esbuild.build({
    entryPoints: [path.join(extRoot, 'src', 'sidepanel', 'sidepanel.ts')],
    bundle: true,
    minify: true,
    legalComments: 'none',
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(stageDir, 'sidepanel', 'sidepanel.js'),
    sourcemap: false
  }),
  esbuild.build({
    entryPoints: [path.join(extRoot, 'src', 'confirm', 'confirm.ts')],
    bundle: true,
    minify: true,
    legalComments: 'none',
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(stageDir, 'confirm', 'confirm.js'),
    sourcemap: false
  }),
  esbuild.build({
    entryPoints: [path.join(extRoot, 'src', 'offscreen', 'offscreen.ts')],
    bundle: true,
    minify: true,
    legalComments: 'none',
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(stageDir, 'offscreen', 'offscreen.js'),
    sourcemap: false
  })
]);

if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
if (process.platform === 'win32') {
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path "${stageDir}\\*" -DestinationPath "${zipPath}" -Force`
  ]);
} else {
  execFileSync('zip', ['-r', zipPath, '.'], { cwd: stageDir });
}

console.log(`Packaged extension zip: ${zipPath}`);
