// No WASI, Emscripten glue, allocator, initialization shim or external libraries.
// Float imports are rounded by the WebAssembly ABI on entry/return.
export const math = {
  sin: Math.sin, sinf: Math.sin, cos: Math.cos, cosf: Math.cos, tanf: Math.tan,
  tanhf: Math.tanh, exp: Math.exp, expf: Math.exp, exp2f: x => 2 ** x,
  log10f: Math.log10, log1p: Math.log1p, powf: Math.pow, atan2f: Math.atan2,
  sqrtf: Math.sqrt, fmod: (x, y) => x % y, fmodf: (x, y) => x % y,
  floor: Math.floor, floorf: Math.floor, ceil: Math.ceil, ceilf: Math.ceil,
  round: x => Math.sign(x) * Math.floor(Math.abs(x) + .5),
  roundf: x => Math.sign(x) * Math.floor(Math.abs(x) + .5),
};
export function audit(bytes) {
  const module = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(module), exports = WebAssembly.Module.exports(module);
  for (const item of imports)
    if (item.module !== 'env' || item.kind !== 'function' || !(Object.hasOwn(math, item.name) || item.name === 'getSamplePtr'))
      throw new Error(`Unexpected runtime dependency: ${JSON.stringify(item)}`);
  const functions = exports.filter(e => e.kind === 'function').map(e => e.name).sort();
  if (functions.join(',') !== 'song_init,song_render' || exports.length !== 3 ||
      !exports.some(e => e.name === 'memory' && e.kind === 'memory'))
    throw new Error(`Unexpected exports: ${JSON.stringify(exports)}`);
  return { functions, mathImports: imports.filter(e => e.name !== 'getSamplePtr').map(e => e.name),
    externalSamples: imports.some(e => e.name === 'getSamplePtr') };
}
export function instantiate(bytes, bufferFrames = 1024, samples = []) {
  audit(bytes);
  const pointers = [];
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { ...math, getSamplePtr: index => pointers[index] ?? 0 },
  });
  const memory = instance.exports.memory;
  // The host reserves output at the old end of memory, beyond all module state.
  // Growing memory is a host action; the player neither allocates nor grows it.
  const size = samples.reduce((n, pcm) => n + (pcm?.byteLength ?? 0), bufferFrames * 2 * 4);
  const pointer = memory.grow(Math.ceil(size / 65536)) * 65536;
  const buffer = new Float32Array(memory.buffer, pointer, bufferFrames * 2);
  let at = pointer + buffer.byteLength;
  for (const pcm of samples) {
    if (pcm == null) { pointers.push(0); continue; }
    if (!(pcm instanceof Float32Array) || !pcm.length) throw new Error('Expected interleaved Float32Array sample buffers');
    pointers.push(at);
    new Float32Array(memory.buffer, at, pcm.length).set(pcm);
    at += pcm.byteLength;
  }
  return { ...instance.exports, pointer, buffer, bufferFrames };
}
