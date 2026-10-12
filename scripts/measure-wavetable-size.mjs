// Reproducible same-voice comparison: sine/wavetable × linear/curved ADSR.
// Usage: node scripts/measure-wavetable-size.mjs PATH/TO/clang++
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const clang = process.argv[2] || process.env.SQRCTL_WASM_CLANG || 'clang++';
const exporter = process.env.SQRCTL_EXPORT || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl_export.exe' : 'sqrctl_export');
const frames = JSON.parse(fs.readFileSync(path.join(root, 'web/src/presets/library.json')))
  .find(p => p.id === 'sqrctl.spectral-drift').graph.nodes.find(n => n.type === 'oscillator.wavetable').data.frames;
function run(bin, args) {
  const r = spawnSync(bin, args, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(r.error?.message || r.stderr || r.stdout);
}
const reports = {};
for (const [name, wave, curved] of [['linear', false, false], ['curved', false, true], ['wavetable', true, false], ['both', true, true]]) {
  const dir = path.join(root, `build/wavetable-size-${name}`); fs.mkdirSync(dir, { recursive: true });
  const operations = [
    { op: 'node.create', id: 'osc', type: wave ? 'oscillator.wavetable' : 'oscillator', parameters: { frequency: [220], amplitude: [.2], ...(wave ? { position: [.37] } : {}) }, data: wave ? { frames } : {} },
    { op: 'node.create', id: 'env', type: curved ? 'adsr.curved' : 'adsr', parameters: { gate: [1], attack: [.01], decay: [.3], sustain: [.7], release: [.2], ...(curved ? { attackCurve: [-.3], decayCurve: [.5], releaseCurve: [-.7] } : {}) } },
    { op: 'node.create', id: 'amp', type: 'gain' },
    ...[['osc', 'amp', 'in'], ['env', 'amp', 'gain'], ['amp', 'master', 'audio']].map(([from, to, input]) => ({ op: 'connect', from, output: 'out', to, input })),
  ];
  fs.writeFileSync(path.join(dir, 'patch.json'), JSON.stringify({ operations }, null, 2));
  run(exporter, ['--patch', path.join(dir, 'patch.json'), '--out', dir, '--seconds', '4', '--sample-rate', '48000']);
  run(process.execPath, ['scripts/build-tiny-wasm.mjs', '--clang', clang, '--source', path.join(dir, 'song.cpp'), '--out', path.join(dir, 'song.wasm')]);
  reports[name] = JSON.parse(fs.readFileSync(path.join(dir, 'wasm-report.json')));
}
fs.writeFileSync(path.join(root, 'build/wavetable-size-comparison.json'), JSON.stringify(reports, null, 2) + '\n');
console.table(Object.fromEntries(Object.entries(reports).map(([name, { wasmBytes, gzipBytes, brotliBytes }]) => [name, { wasmBytes, gzipBytes, brotliBytes }])));
