import { readFileSync } from 'node:fs';
import { audit, instantiate } from './tiny-wasm.mjs';

const [wasm, reference] = process.argv.slice(2);
if (!wasm || !reference) throw new Error('Usage: node scripts/test-tiny-wasm.mjs song.wasm reference.f32');
const bytes = readFileSync(reference);
if (!bytes.length || bytes.length % 8) throw new Error('Expected interleaved stereo float32 reference');
const expected = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
const binary = readFileSync(wasm);
const samples = audit(binary).externalSamples ? [0, 1].map(index => {
  const pcm = readFileSync(reference + '.' + index);
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
}) : [];
const song = instantiate(binary, 1024, samples);
let maxError = 0, squared = 0, energy = 0;
const actual = new Float32Array(expected.length);
song.song_init(); song.song_render(0, 0);
const blocks = [1, 17, 31, 128, 257, 1024];
let block = 0;
for (let at = 0; at < actual.length / 2;) {
  const frames = Math.min(blocks[block++ % blocks.length], actual.length / 2 - at);
  song.song_render(song.pointer, frames);
  actual.set(song.buffer.subarray(0, frames * 2), at * 2); at += frames;
}
for (let i = 0; i < expected.length; ++i) {
  if (!Number.isFinite(actual[i])) throw new Error(`Nonfinite sample ${i}`);
  const delta = Math.abs(actual[i] - expected[i]);
  maxError = Math.max(maxError, delta); squared += delta * delta; energy += Math.abs(actual[i]);
}
song.song_init();
for (let at = 0; at < actual.length / 2;) {
  const frames = Math.min(song.bufferFrames, actual.length / 2 - at);
  song.song_render(song.pointer, frames);
  for (let i = 0; i < frames * 2; ++i)
    if (song.buffer[i] !== actual[at * 2 + i]) throw new Error('Restart or callback subdivision changed output');
  at += frames;
}
song.song_render(song.pointer, 16);
if (song.buffer.subarray(0, 32).some(x => x !== 0)) throw new Error('Export did not end in silence');
console.log(JSON.stringify({ wasm, frames: expected.length / 2, maxError, rmsError: Math.sqrt(squared / expected.length), absoluteSum: energy }));
if (maxError > 1e-5 || !energy) throw new Error('WASM/reference parity failed');
