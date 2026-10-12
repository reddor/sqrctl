import type { Operation } from './types';

export const songInfoFields = [
  { key: 'title', label: 'Song title', maxLength: 200 },
  { key: 'artist', label: 'Artist', maxLength: 200 },
  { key: 'description', label: 'Description', maxLength: 4000 },
] as const;
export type SongInfo = Record<typeof songInfoFields[number]['key'], string>;

export function readSongInfo(data: Record<string, unknown>): SongInfo {
  return {
    title: typeof data.title === 'string' ? data.title : '',
    artist: typeof data.artist === 'string' ? data.artist : '',
    description: typeof data.description === 'string' ? data.description : '',
  };
}

// Merge only edited fields into the latest metadata, preserving arrangement
// notes and other callers' changes. Check those fields inside the write queue.
export function songInfoOperations(data: Record<string, unknown>, changes: Partial<SongInfo>, expected?: Partial<SongInfo>): Operation[] {
  const current = readSongInfo(data), next = { ...data };
  let changed = false;
  for (const { key, label, maxLength } of songInfoFields) {
    if (!Object.hasOwn(changes, key)) continue;
    const value = changes[key];
    if (typeof value !== 'string' || value.trim().length > maxLength) throw new Error(`${label} must be text of at most ${maxLength} characters.`);
    if (expected && Object.hasOwn(expected, key) && current[key] !== expected[key])
      throw new Error('Song info changed elsewhere. Reload it before saving.');
    if (value.trim() === current[key]) continue;
    changed = true;
    if (value.trim()) next[key] = value.trim(); else delete next[key];
  }
  return changed ? [{ op: 'document.data', data: next }] : [];
}
