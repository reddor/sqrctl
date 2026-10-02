// Compare isolated operators under the same fixed-rate tiny-player build.
// Usage: node scripts/measure-percussion-size.mjs PATH/TO/clang++
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const clang = process.argv[2] || process.env.SQRCTL_WASM_CLANG || 'clang++';
const exporter = process.env.SQRCTL_EXPORT || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl_export.exe' : 'sqrctl_export');
const string = { frequency: [220], gate: [1], pluck: [.3], brightness: [.7], decay: [2] };
const fixtures = [
  ['white', 'noise', { amplitude: [.2] }],
  ['colored', 'noise.color', { amplitude: [.2] }, { color: 'pink' }],
  ['dust', 'noise.dust', { density: [1000], amplitude: [.2] }],
  ['curved', 'adsr.curved', { gate: [1], attack: [.001], decay: [.2], sustain: [0], decayCurve: [-.6] }],
  ['percussive', 'envelope.percussive', { trigger: [1], attack: [.001], decay: [.2], decayCurve: [-.6] }],
  ['string', 'resonator.string', string],
  ['stiff-string', 'resonator.string.stiff', { ...string, stiffness: [.6], pickup: [.22] }],
];
const reports = {};
function run(bin, args) {
  const r = spawnSync(bin, args, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(r.error?.message || r.stderr || r.stdout);
}
for (const [name, type, parameters, data = {}] of fixtures) {
  const dir = path.join(root, `build/percussion-size-${name}`); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'patch.json'), JSON.stringify({ operations: [
    { op: 'node.create', id: 'source', type, parameters, data },
    { op: 'connect', from: 'source', output: 'out', to: 'master', input: 'audio' },
  ] }, null, 2));
  run(exporter, ['--patch', path.join(dir, 'patch.json'), '--out', dir, '--seconds', '4', '--sample-rate', '48000']);
  run(process.execPath, ['scripts/build-tiny-wasm.mjs', '--clang', clang, '--source', path.join(dir, 'song.cpp'), '--out', path.join(dir, 'song.wasm')]);
  reports[name] = JSON.parse(fs.readFileSync(path.join(dir, 'wasm-report.json')));
}
fs.writeFileSync(path.join(root, 'build/percussion-size-comparison.json'), JSON.stringify(reports, null, 2) + '\n');
console.table(Object.fromEntries(Object.entries(reports).map(([name, { wasmBytes, gzipBytes, brotliBytes }]) => [name, { wasmBytes, gzipBytes, brotliBytes }])));
