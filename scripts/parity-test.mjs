import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import createModule from '../build/wasm/sqrctl.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.env.SQRCTL_NATIVE || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl');
fs.mkdirSync(path.join(root, 'out'), { recursive: true });
const wavPath = path.join(root, 'out/native-parity.wav');
function native(args) {
  const result = spawnSync(executable, args, { cwd: root, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr);
  return result.stdout;
}
const patch = process.argv[2] || 'examples/basic.json', seconds = Number(process.argv[3] || '0.25');
if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120) throw new Error('Expected 0..120 seconds');
const frames = Math.floor(seconds * 48000);
native(['--patch', patch, '--render', wavPath, '--seconds', String(seconds)]);
const expectedDocument = JSON.parse(native(['--patch', patch, '--dump']));
const wav = fs.readFileSync(wavPath);
const wasm = await createModule();
function string(text) { const n = wasm.lengthBytesUTF8(text) + 1; const p = wasm._malloc(n); wasm.stringToUTF8(text, p, n); return p; }
const session = string('parity'), engine = wasm._sqr_create(48000, 1, 0);
function request(method, params, id) {
  const pointer = string(JSON.stringify({ v: 1, kind: 'request', requestId: id, method, params }));
  wasm._sqr_submit(engine, session, pointer); wasm._free(pointer);
  const reply = JSON.parse(wasm.UTF8ToString(wasm._sqr_poll(engine, session)));
  if (!reply.ok) throw new Error(JSON.stringify(reply));
  return reply.result;
}
const patchData = JSON.parse(fs.readFileSync(path.resolve(root, patch)));
request(patchData.format ? 'document.load' : 'transaction', patchData.format ? { document: patchData } : patchData, 'create');
const actualDocument = request('snapshot', {}, 'snapshot');
if (JSON.stringify(expectedDocument) !== JSON.stringify(actualDocument)) throw new Error('Native/WASM document mismatch');
request('transport', { action: 'play' }, 'play');
const buffer = wasm._malloc(2 * 257 * 4), sizes = [7, 13, 32, 64, 128, 257];
let error = 0, frame = 0, block = 0, worstFrame = 0, firstMismatch = null;
while (frame < frames) {
  const n = Math.min(sizes[block++ % sizes.length], frames - frame);
  wasm._sqr_process(engine, buffer, 2, n);
  for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) {
    const actual = wasm.HEAPF32[buffer / 4 + c * n + i];
    const expected = wav.readFloatLE(44 + ((frame + i) * 2 + c) * 4);
    if (!Number.isFinite(actual) || !Number.isFinite(expected)) throw new Error(`Nonfinite audio at ${frame + i}`);
    const difference = Math.abs(actual - expected);
    if (difference > error) { error = difference; worstFrame = frame + i; }
    if (difference > .000002 && firstMismatch === null) firstMismatch = { frame: frame + i, channel: c, actual, expected };
  }
  frame += n;
}
wasm._free(buffer); wasm._free(session); wasm._sqr_destroy(engine);
if (error > 0.000002) throw new Error(`Native/WASM audio mismatch: ${JSON.stringify({ error, worstFrame, firstMismatch })}`);
console.log(JSON.stringify({ patch, frames, channels: 2, maxAbsoluteError: error, documentsMatch: true }));
