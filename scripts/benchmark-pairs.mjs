// Compare the same kernels with/without voice-expression and coefficient sharing.
// Existing shared parameter buffers remain enabled in both modes.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const trials = Number(process.argv[2] ?? 3);
if (!Number.isInteger(trials) || trials < 1 || trials > 20) throw new Error('Expected 1..20 paired trials');
const fixtures = [
  ['held', ['32', '8', '2']],
  ['modulated', ['--modulated', '32', '8', '2']],
  ['track', ['--patch', 'examples/track.json', '32']],
];
const native = path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl_benchmark.exe' : 'sqrctl_benchmark');
const targets = [['native', native, []], ['wasm', process.execPath, ['build/wasm/sqrctl_benchmark.js']]];
const results = [];
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
mkdirSync(path.join(root, 'out'), { recursive: true });
for (const [target, executable, prefix] of targets) {
  for (const [fixture, args] of fixtures) {
    const gains = [], reference = [], shared = [];
    for (let trial = 0; trial < trials; trial++) {
      const pair = {};
      for (const shareWork of trial % 2 ? [true, false] : [false, true]) {
        const run = spawnSync(executable, [...prefix, ...args, ...(shareWork ? [] : ['--reference'])], { cwd: root, encoding: 'utf8' });
        if (run.error || run.status !== 0) throw new Error(run.error?.message || run.stderr || run.stdout);
        const result = JSON.parse(run.stdout);
        pair[shareWork ? 'shared' : 'reference'] = result;
        results.push({ target, fixture, trial, ...result });
        writeFileSync(path.join(root, 'out/benchmark-sharing-paired.jsonl'), results.map(r => JSON.stringify(r)).join('\n') + '\n');
      }
      if (pair.shared.checksum !== pair.reference.checksum) throw new Error(`Checksum differs: ${target}/${fixture}`);
      reference.push(pair.reference.realtimePercent);
      shared.push(pair.shared.realtimePercent);
      gains.push(100 * (1 - pair.shared.renderMs / pair.reference.renderMs));
    }
    console.log(JSON.stringify({ target, fixture, trials, referencePercent: median(reference), sharedPercent: median(shared),
      pairedReductionPercent: median(gains), minimumReductionPercent: Math.min(...gains), maximumReductionPercent: Math.max(...gains) }));
  }
}
