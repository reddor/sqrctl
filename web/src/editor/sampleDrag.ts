import { materialize, type Sound } from './sampleCatalog';

const mime = 'application/sqrctl-library-wav';
let pending: { token: string; load: NonNullable<Sound['load']> } | undefined;

export function startSoundDrag(transfer: DataTransfer, sound: Sound) {
  if (!sound.load) return;
  // Pass only a short-lived token. No file paths or audio leave the page.
  const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
  pending = { token, load: () => materialize(sound) };
  transfer.setData(mime, token);
  transfer.effectAllowed = 'copy';
}
export function endSoundDrag() { pending = undefined; }
export function isSoundDrag(transfer: DataTransfer) {
  return transfer.types.includes('Files') || transfer.types.includes(mime);
}
export async function droppedSound(transfer: DataTransfer) {
  if (transfer.types.includes(mime)) {
    const current = pending;
    if (!current || current.token !== transfer.getData(mime)) throw new Error('Drag the sound from this window’s Samples panel.');
    pending = undefined;
    return current.load();
  }
  if (transfer.files.length !== 1) throw new Error('Drop one WAV at a time.');
  return transfer.files[0];
}
