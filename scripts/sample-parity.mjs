// Generate a known stereo PCM24 recording. The native CLI and WASM decoder
// must agree on its ID and on every rendered frame at another sample rate.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import createModule from '../build/wasm/sqrctl.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = process.env.SQRCTL_NATIVE || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl');
const cwd = mkdtempSync(path.join(root, 'build/sample-parity-'));
const file = name => path.join(cwd, name);
function native(...args) {
  const result = spawnSync(path.resolve(cli), ['--sample-dir', 'library', ...args], { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}
const frames = 4410;
const wav = Buffer.alloc(44 + frames * 6);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(44100 * 6, 28);
wav.writeUInt16LE(6, 32); wav.writeUInt16LE(24, 34); wav.write('data', 36);
wav.writeUInt32LE(frames * 6, 40);
for (let i = 0; i < frames; ++i) {
  wav.writeIntLE(Math.round(6000000 * Math.cos(i * .05)), 44 + i * 6, 3);
  wav.writeIntLE(Math.round(-4000000 * Math.cos(i * .08)), 47 + i * 6, 3);
}
writeFileSync(file('take.wav'), wav);
const imported = native('--sample', 'take.wav', '--dump');
assert.equal(imported.status, 0, imported.stderr);
const { id } = JSON.parse(imported.stderr);
const repeat = native('--sample', 'take.wav', '--dump');
assert.equal(repeat.status, 0, repeat.stderr);
assert.deepEqual(readdirSync(file('library')), [id.slice(7) + '.wav']);
renameSync(file('take.wav'), file('moved.wav'));
const patch = { operations: [
  { op: 'node.create', id: 'hit', type: 'sample', parameters: { gate: [1] }, data: { asset: id } },
  { op: 'connect', id: 'audio', from: 'hit', output: 'out', to: 'master', input: 'audio' },
  { op: 'node.create', id: 'wave', type: 'sequencer.wave', data: {
    patterns: [{ id: 'p', asset: id, startFrame: 101, endFrame: 3402, length: .063 }],
    clips: [{ id: 'c', pattern: 'p', beat: .01, offset: .022, length: .22, loop: true }]
  } },
  { op: 'node.create', id: 'track', type: 'mixer.channel', data: { target: 'mixer-sum' } },
  { op: 'connect', id: 'route', from: 'wave', output: 'out', to: 'track', input: 'in' }
] };
writeFileSync(file('song.json'), JSON.stringify(patch));
const saved = native('--patch', 'song.json', '--dump');
assert.equal(saved.status, 0, saved.stderr);
writeFileSync(file('saved.json'), saved.stdout);
const rendered = native('--patch', 'saved.json', '--render', 'result.wav', '--seconds', '0.125');
assert.equal(rendered.status, 0, rendered.stderr);
const expected = readFileSync(file('result.wav'));
assert.equal(expected.readFloatLE(44), 6000000 / 8388608);
assert.equal(expected.readFloatLE(48), -4000000 / 8388608);

const w = await createModule(), engine = w._sqr_create(48000, 1, 0);
const ptr = w._malloc(wav.length);
w.HEAPU8.set(wav, ptr);
const info = JSON.parse(w.UTF8ToString(w._sqr_sample_decode(engine, ptr, wav.length)));
assert.equal(info.id, id);
assert(w._sqr_sample_finish(engine, 1));
const request = JSON.stringify({ v: 1, kind: 'request', requestId: '1', method: 'transaction', params: patch });
w.stringToUTF8('test', ptr, 8);
w.stringToUTF8(request, ptr + 8, wav.length - 8);
assert(w._sqr_submit(engine, ptr, ptr + 8));
assert(JSON.parse(w.UTF8ToString(w._sqr_poll(engine, ptr))).ok);
w.stringToUTF8(JSON.stringify({ v: 1, kind: 'request', requestId: '2', method: 'transport', params: { action: 'play' } }), ptr + 8, wav.length - 8);
assert(w._sqr_submit(engine, ptr, ptr + 8));
assert(JSON.parse(w.UTF8ToString(w._sqr_poll(engine, ptr))).ok);
assert(Math.abs(expected.readFloatLE(44 + 5200 * 8)) > .001, 'Wave loop should outlast the sampler');
let maxError = 0;
for (let offset = 0; offset < 6000; offset += 173) {
  const n = Math.min(173, 6000 - offset);
  w._sqr_process(engine, ptr, 2, n);
  for (let c = 0; c < 2; ++c) for (let i = 0; i < n; ++i) {
    const diff = w.HEAPF32[ptr / 4 + c * n + i] - expected.readFloatLE(44 + ((offset + i) * 2 + c) * 4);
    maxError = Math.max(maxError, Math.abs(diff));
  }
}
w._free(ptr);
w._sqr_destroy(engine);
assert(maxError < 2e-6);
const object = file('library/' + id.slice(7) + '.wav');
const corrupt = readFileSync(object);
corrupt[44] ^= 1;
writeFileSync(object, corrupt);
const rejected = native('--patch', 'saved.json', '--dump');
assert.notEqual(rejected.status, 0);
assert.match(rejected.stderr, /content mismatch/);
console.log(JSON.stringify({ id, maxError, frames: 6000, corruptStoreRejected: true }));
