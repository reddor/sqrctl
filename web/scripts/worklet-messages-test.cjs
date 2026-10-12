const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function processor() {
  const heap = new ArrayBuffer(128 * 1024 * 1024);
  const posted = [];
  let Processor, pointer = 8, performanceCount = 0, midiCount = 0, overflow = 0, panic = 0;
  const wasm = {
    HEAPU8: new Uint8Array(heap), HEAPF32: new Float32Array(heap),
    _malloc(bytes) { const result = pointer; pointer += bytes; return result; },
    _sqr_render_create: () => 1,
    _sqr_render_process_io() {},
    _sqr_render_performance(_renderer, address) {
      new Uint8Array(heap, address, 128 * 56).fill(37);
      const count = performanceCount; performanceCount = 0; return count;
    },
    _sqr_render_performance_overflow() { const value = overflow; overflow = 0; return value; },
    _sqr_render_midi_output(_renderer, address) {
      new Uint32Array(heap, address, 128 * 5).fill(0x643c90);
      const count = midiCount; midiCount = 0; return count;
    },
    _sqr_render_midi_panic() { const value = panic; panic = 0; return value; },
  };
  const source = readFileSync(path.resolve(__dirname, '../../hosts/wasm/worklet.mjs'), 'utf8');
  vm.runInNewContext(source.replace(/^import createModule[^\n]*\n/, ''), {
    createModule: async () => wasm, currentTime: 0,
    AudioWorkletProcessor: class {
      port = { postMessage(message) { posted.push(structuredClone(message)); } };
    },
    registerProcessor(_name, implementation) { Processor = implementation; },
  });
  const instance = new Processor({ processorOptions: { channels: 2, inputChannels: 2 } });
  await instance.port.onmessage({ data: { type: 'init', bytes: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) } });
  assert.equal(instance.ready, true);
  posted.length = 0;
  return {
    posted,
    queue(performance, midi, lost = 0, reset = 0) { performanceCount = performance; midiCount = midi; overflow = lost; panic = reset; },
    process() { instance.process([], [[new Float32Array(128), new Float32Array(128)]]); },
    ack(type) { return instance.port.onmessage({ data: { type: `${type}-ack` } }); },
  };
}

test('recording and MIDI messages clone only bounded event buffers, not the WASM heap', async () => {
  const p = await processor();
  p.queue(128, 128);
  p.process();
  assert.equal(p.posted.length, 2);
  const [performance, midi] = p.posted;
  assert.equal(performance.type, 'performance');
  assert.equal(performance.records.buffer.byteLength, 128 * 56);
  assert.equal(performance.count, 128);
  assert.equal(performance.records.at(-1), 37);
  assert.equal(midi.type, 'midi-output');
  assert.equal(midi.records.buffer.byteLength, 128 * 5 * 4);
  assert.equal(midi.count, 128);
  assert.equal(midi.records.at(-1), 0x643c90);

  // Keep at most one message of each kind in flight without losing queued events.
  p.queue(3, 4);
  p.process();
  assert.equal(p.posted.length, 2);
  await p.ack('performance'); await p.ack('midi-output');
  p.process();
  assert.deepEqual(p.posted.slice(2).map(m => m.count), [3, 4]);
  assert.equal(performance.count, 128);
  assert.notEqual(performance.records.buffer, p.posted[2].records.buffer);

  await p.ack('performance'); await p.ack('midi-output');
  p.queue(0, 0, 1, 1);
  p.process();
  assert.equal(p.posted[4].overflow, 1);
  assert.equal(p.posted[5].panic, 1);
  assert.equal(p.posted[4].count, 0);
  assert.equal(p.posted[5].count, 0);
});
