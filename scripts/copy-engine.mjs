// Copies the Stockfish WASM builds the app loads at runtime into public/engine/,
// so Vite serves them in dev and ships them in the build. The files are build
// artifacts of the `stockfish` npm package, hence git-ignored.
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = join(dirname(require.resolve('stockfish/package.json')), 'bin');
const targetDir = join(root, 'public', 'engine');

// Lite builds only: the full builds are ~94 MB each.
const files = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
  'stockfish-19-lite.js',
  'stockfish-19-lite.wasm',
];

async function isUpToDate(src, dest) {
  try {
    const [a, b] = await Promise.all([stat(src), stat(dest)]);
    return a.size === b.size && a.mtimeMs <= b.mtimeMs;
  } catch {
    return false;
  }
}

await mkdir(targetDir, { recursive: true });
let copied = 0;
for (const name of files) {
  const src = join(sourceDir, name);
  const dest = join(targetDir, name);
  if (await isUpToDate(src, dest)) continue;
  await copyFile(src, dest);
  copied++;
}
console.log(`copy-engine: ${copied} copied, ${files.length - copied} up to date -> public/engine/`);
