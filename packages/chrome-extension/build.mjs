import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const root = import.meta.dirname;
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });
fs.cpSync(publicDir, distDir, { recursive: true });

// Copy sidepanel CSS into dist/sidepanel/
fs.copyFileSync(
  path.join(root, 'src', 'sidepanel', 'sidepanel.css'),
  path.join(distDir, 'sidepanel', 'sidepanel.css')
);

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(root, 'src', 'background.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(distDir, 'background.js'),
    sourcemap: true
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src', 'overlay.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(distDir, 'overlay.js'),
    sourcemap: false
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src', 'sidepanel', 'sidepanel.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(distDir, 'sidepanel', 'sidepanel.js'),
    sourcemap: true
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src', 'confirm', 'confirm.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(distDir, 'confirm', 'confirm.js'),
    sourcemap: true
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src', 'offscreen', 'offscreen.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome137',
    outfile: path.join(distDir, 'offscreen', 'offscreen.js'),
    sourcemap: true
  })
]);

console.log('Built @antigravity-muse/chrome-extension -> dist/');
