import type { SoundMeta } from './sampleCatalog';

// Inspect chunk headers without decoding the collection into the engine.
// For files within the browser playback budget, compute the same canonical
// digest as make_sample. The engine always verifies audio on actual import.
export async function inspectWav(file: File, path: string): Promise<SoundMeta> {
  const invalid = () => { throw new Error('Unsupported or malformed WAV'); };
  const head = await file.slice(0, 4096).arrayBuffer();
  const header = new DataView(head);
  if (head.byteLength < 12 || header.getUint32(0, true) !== 0x46464952 || header.getUint32(8, true) !== 0x45564157) invalid();
  const end = header.getUint32(4, true) + 8;
  if (end > file.size) invalid();
  let type = 0, rate = 0, channels = 0, bits = 0, stride = 0, data = 0, size = 0, chunks = 0;
  for (let at = 12; at < end;) {
    if (at + 8 > end || ++chunks > 1024) invalid();
    const view = at + 24 <= head.byteLength ? new DataView(head, at) : new DataView(await file.slice(at, at + 24).arrayBuffer());
    const tag = view.getUint32(0, true), length = view.getUint32(4, true);
    if (at + 8 + length > end) invalid();
    if (tag === 0x20746d66) {
      if (type || length < 16) invalid();
      type = view.getUint16(8, true); channels = view.getUint16(10, true);
      rate = view.getUint32(12, true); stride = view.getUint16(20, true); bits = view.getUint16(22, true);
    } else if (tag === 0x61746164) {
      if (data || !length) invalid();
      data = at + 8; size = length;
    }
    at += 8 + length + (length & 1);
  }
  if (!data || ![1, 2].includes(channels) || rate < 8000 || rate > 192000 || stride !== channels * bits / 8 ||
      size % stride || !(type === 1 && (bits === 16 || bits === 24) || type === 3 && bits === 32)) invalid();
  const frames = size / stride;
  const meta = { path, size: file.size, modified: file.lastModified, rate, frames, channels };
  // Large sources can still play on a native host. Use a location key until
  // a definitive ID becomes available, keeping scan scratch space bounded.
  if (frames * channels * 4 > 16 * 1024 ** 2 || !crypto.subtle)
    return { ...meta, id: 'location:' + JSON.stringify([path, file.size, file.lastModified]) };
  const input = new DataView(await file.slice(data, data + size).arrayBuffer());
  const output = new DataView(new ArrayBuffer(16 + frames * channels * 4));
  output.setUint32(0, 0x31525153, true); // SQR1
  output.setUint32(4, rate, true); output.setUint32(8, channels, true); output.setUint32(12, frames, true);
  for (let i = 0, dest = 16; i < size; i += bits / 8, dest += 4) {
    const x = bits === 16 ? input.getInt16(i, true) / 32768 :
      bits === 24 ? (input.getUint16(i, true) + 65536 * input.getInt8(i + 2)) / 8388608 : input.getFloat32(i, true);
    if (!Number.isFinite(x)) invalid();
    output.setFloat32(dest, x === 0 ? 0 : x, true);
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', output.buffer));
  return { ...meta, id: 'sha256:' + Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') };
}
