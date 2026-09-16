import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { audit } from './tiny-wasm.mjs';

const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!['--clang', '--source', '--out'].includes(key) || !process.argv[i + 1])
    throw new Error('Usage: node scripts/build-tiny-wasm.mjs --clang CLANG --source song.cpp --out song.wasm');
  options[key.slice(2)] = process.argv[i + 1];
}
if (!options.source || !options.out) throw new Error('--source and --out are required');
const compiler = options.clang || process.env.SQRCTL_WASM_CLANG || 'clang++';
const args = ['--target=wasm32-unknown-unknown', '-std=c++17', '-Oz', '-flto', '-nostdlib',
  '-ffreestanding', '-fno-builtin', '-fno-exceptions', '-fno-rtti', '-fno-stack-protector',
  '-ffp-contract=off', '-fvisibility=hidden', '-Wl,--no-entry', '-Wl,--export=song_init',
  '-Wl,--export=song_render', '-Wl,--export-memory', '-Wl,--allow-undefined',
  '-Wl,--gc-sections', '-Wl,--strip-all', '-Wl,--compress-relocations', resolve(options.source), '-o', resolve(options.out)];
const result = spawnSync(compiler, args, { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`WASM compilation failed (${result.status}); use a Clang build with the wasm32 target and wasm-ld`);
const bytes = readFileSync(options.out);
const info = audit(bytes);
const report = { ...info, wasmBytes: statSync(options.out).size,
  gzipBytes: gzipSync(bytes, { level: 9 }).length,
  brotliBytes: brotliCompressSync(bytes).length,
  compressionNote: 'Generic compression sizes, not demoscene executable packer results' };
writeFileSync(resolve(dirname(options.out), 'wasm-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
