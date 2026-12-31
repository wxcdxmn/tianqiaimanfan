#!/usr/bin/env node
// Copies the pinned onnxruntime-web JSEP runtime into public/ort.
// public/ort is gitignored; this keeps fresh clones buildable without manual copies.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destDir = resolve(root, 'public/ort');
const ortRoot = resolve(dirname(fileURLToPath(import.meta.resolve('onnxruntime-web/all'))), '..');
const files = [
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
];

mkdirSync(destDir, { recursive: true });
let copied = 0;
for (const file of files) {
  const source = resolve(ortRoot, 'dist', file);
  const dest = resolve(destDir, file);
  if (!existsSync(source)) {
    throw new Error(`Missing ORT runtime source: ${source}. Run npm install first.`);
  }
  if (existsSync(dest) && readFileSync(dest).equals(readFileSync(source))) continue;
  copyFileSync(source, dest);
  copied += 1;
  console.log(`[ort] synced ${file}`);
}
if (copied === 0) console.log('[ort] public/ort already up to date');
