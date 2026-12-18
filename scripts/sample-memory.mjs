// Run against the fixed-heap shipping module. The behavior-test binary grows
// memory and cannot answer whether a candidate fits an AudioWorklet.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import createModule from '../build/wasm/sqrctl.mjs';

const MiB = 1024 ** 2, block = 256 * 1024;
const mb = bytes => +(bytes / MiB).toFixed(2);
const patch = name => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)));
function string(w, text) {
  const n = w.lengthBytesUTF8(text) + 1, p = w._malloc(n);
  assert(p);
  w.stringToUTF8(text, p, n);
  return p;
}
function upload(c, e, r, h, bytes) {
  const p = c._malloc(bytes + 44);
  assert(p);
  const wav = Buffer.from(c.HEAPU8.buffer, p, bytes + 44);
  wav.write('RIFF'); wav.writeUInt32LE(bytes + 36, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(3, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(384000, 28);
  wav.writeUInt16LE(8, 32); wav.writeUInt16LE(32, 34); wav.write('data', 36);
  wav.writeUInt32LE(bytes, 40);
  new Float32Array(wav.buffer, p + 44, bytes / 4).fill(.015625);
  const header = Buffer.alloc(16);
  header.write('SQR1'); header.writeUInt32LE(48000, 4); header.writeUInt32LE(2, 8);
  header.writeUInt32LE(bytes / 8, 12);
  const expected = 'sha256:' + createHash('sha256').update(header).update(wav.subarray(44)).digest('hex');
  const desc = JSON.parse(c.UTF8ToString(c._sqr_sample_decode(e, p, wav.length)));
  c._free(p);
  assert.equal(desc.id, expected, desc.error);
  const id = string(r, desc.id);
  const dest = r._sqr_render_sample_reserve(h, id, desc.rate, desc.channels, desc.frames);
  assert(dest);
  for (let offset = 0; offset < bytes; offset += block) {
    const buf = c.HEAPU8.slice(desc.pointer + offset, desc.pointer + Math.min(bytes, offset + block));
    r.HEAPU8.set(buf, dest + offset);
  }
  assert(r._sqr_render_sample_finish(h, 1));
  assert(c._sqr_sample_finish(e, 1));
  r._free(id);
  return desc.id;
}

async function trial(scene, mib, pressure) {
  const c = await createModule(), r = await createModule();
  const e = c._sqr_create(48000, 0, 0), h = r._sqr_render_create(1);
  assert(e && h);
  assert.equal(c.HEAPU8.byteLength, 128 * MiB);
  assert.equal(r.HEAPU8.byteLength, 128 * MiB);
  // Match worklet IO, performance and MIDI scratch capacity.
  const out = r._malloc(4 * 1024 * 4 + 128 * (56 + 20));
  const session = string(c, 'bench'), runtime = string(c, '@runtime');
  let serial = 0, maxPlan = 0, installs = 0, peak = 0;
  function install() {
    const n = c._sqr_plan_size(e), src = c._sqr_export_plan(e), dst = r._malloc(n);
    assert(n && src && dst);
    maxPlan = Math.max(maxPlan, n);
    r.HEAPU8.set(c.HEAPU8.slice(src, src + n), dst);
    assert(r._sqr_render_install(h, dst, n), 'candidate installation failed');
    // Both graphs and the transfer are resident at this point.
    peak = Math.max(peak, r._sqr_heap_break());
    r._sqr_render_process(h, out, 2, 0);
    r._sqr_render_collect(h);
    r._free(dst);
    ++installs;
  }
  function request(method, params = {}) {
    const p = string(c, JSON.stringify({ v: 1, kind: 'request', requestId: String(++serial), method, params }));
    assert(c._sqr_submit(e, session, p));
    c._free(p);
    for (let msg; (msg = c._sqr_poll(e, runtime));) {
      if (JSON.parse(c.UTF8ToString(msg)).event === 'runtime.plan') install();
    }
    const reply = JSON.parse(c.UTF8ToString(c._sqr_poll(e, session)));
    assert(reply.ok, JSON.stringify(reply.error));
    return reply.result;
  }
  const budget = request('hello').samples.bytes;
  const reserved = pressure ? r._malloc(pressure * MiB) : 0;
  if (pressure) {
    assert(reserved);
    r.HEAPU8.fill(1, reserved, reserved + pressure * MiB);
  }
  const stress = scene === 'delays' || scene === 'combined';
  if (!stress) request('document.load', { document: patch(scene) });
  const operations = [];
  function source(id, type, params = {}, data = {}) {
    operations.push({ op: 'node.create', id, type, parameters: params, data },
      { op: 'connect', id: 'to-' + id, from: id, output: 'out', to: 'master', input: 'audio' });
  }
  if (stress) for (let i = 0; i < 29; ++i) source('delay' + i, 'delay');
  if (scene === 'combined') for (let i = 0; i < 32; ++i) {
    const frame = Array(32).fill(0);
    frame[i] = 32767;
    source('table' + i, 'oscillator.wavetable', { amplitude: [.01] }, { frames: Array(8).fill(frame) });
    const parent = 'instrument' + i;
    operations.push({ op: 'node.create', id: parent, type: 'instrument', data: { voices: 8 } },
      { op: 'node.create', id: 'osc' + i, type: 'oscillator', parent },
      { op: 'node.create', id: 'send' + i, type: 'group.output', data: { port: 'audio' }, parent },
      { op: 'connect', id: 'voice' + i, from: 'osc' + i, output: 'out', to: 'send' + i, input: 'in' },
      { op: 'connect', id: 'mix' + i, from: parent, output: 'audio', to: 'master', input: 'audio' });
  }
  if (operations.length) request('transaction', { operations });
  // Import into a running project, then share it between voices and Wave lanes.
  operations.length = 0;
  const asset = mib ? upload(c, e, r, h, mib * MiB) : null;
  if (asset) {
    for (let i = 0; i < 4; ++i) {
      source('hit' + i, 'sample', { gate: [1] }, { asset });
      source('wave' + i, 'sequencer.wave', {}, {
        patterns: [{ id: 'loop', asset, startFrame: 0, endFrame: mib * MiB / 8, length: 64 }],
        clips: [{ id: 'clip', pattern: 'loop', beat: 0, length: 128, loop: true }]
      });
    }
    request('transaction', { operations });
  }
  const plan = request('plan');
  assert.equal(plan.sampleBytes, mib * MiB);
  assert.equal(plan.sampleCount, asset ? 1 : 0);
  assert(maxPlan < MiB, 'PCM leaked into the plan');
  assert(r._sqr_render_event(h, 3, 0n, 0n, 0n, 0, 0, 0n, 0n, 0n));
  const timings = [];
  for (let pass = 0; pass < 4; ++pass) {
    const before = installs;
    request('transaction', { operations: [{ op: 'node.create', id: 'edit' + pass, type: 'constant' }] });
    assert(installs > before, 'missing structural replacement');
    for (let k = 0; k < 128; ++k) {
      const start = performance.now();
      r._sqr_render_process(h, out, 2, 128);
      if (pass) timings.push(performance.now() - start);
      assert(Number.isFinite(r.HEAPF32[out / 4]));
      if (asset && scene === 'delays') assert.equal(r.HEAPF32[out / 4], .125);
    }
  }
  timings.sort((a,b) => a - b);
  const status = JSON.parse(r.UTF8ToString(r._sqr_render_status(h)));
  assert.equal(status.sampleBytes, mib * MiB);
  assert.equal(status.droppedEvents, 0);
  assert.equal(status.sampleBudget, budget);
  const result = { scene, pcmMiB: mib, extraMiB: pressure, workerMiB: mb(c._sqr_heap_break()),
    rendererMiB: mb(peak), remainingMiB: mb(r.HEAPU8.byteLength - peak),
    maxPlanBytes: maxPlan, renderP99ms: +timings[Math.floor(.99 * timings.length)].toFixed(3) };
  r._free(reserved); r._free(out); c._free(session); c._free(runtime);
  r._sqr_render_destroy(h); c._sqr_destroy(e);
  console.log(JSON.stringify(result));
}
const scenes = process.argv.slice(2);
for (const scene of scenes.length ? scenes : ['race-condition', 'night-ferry', 'delays', 'combined']) {
  for (const mib of [0, 8, 16]) await trial(scene, mib, 0);
  if (scene === 'delays') for (const extra of [8, 16]) await trial(scene, 16, extra);
  if (scene === 'combined') await trial(scene, 16, 8);
}
