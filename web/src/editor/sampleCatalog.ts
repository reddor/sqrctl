import type { SampleInfo } from '../core/transport';
import type { SampleFile } from './samples';

export interface SoundMeta extends Omit<SampleInfo, 'bytes'> {
  path: string; size: number; modified: number;
}
export interface Sound extends SoundMeta {
  collection: string;
  load?: (signal?: AbortSignal) => Promise<File>;
}
export interface ServerSound extends Omit<SoundMeta, 'modified'> { index: number; generation: number }
export interface ServerPage {
  scanning: boolean; total: number; generation: number; visited: number; skipped: number; items: ServerSound[];
}
export type ServerSamples = <T>(params: Record<string, unknown>) => Promise<T>;
export interface Annotation { favorite?: boolean; tags?: string[] }

// Keep the expected digest out of serialized drags and document data. A
// stale scan must never silently assign a different sound to a sampler.
const expected = new WeakMap<File, string>();
export async function materialize(sound: Sound) {
  if (!sound.load) throw new Error('Reconnect the sample folder first.');
  const file = await sound.load();
  if (sound.id.startsWith('sha256:')) expected.set(file, sound.id);
  return file;
}
export const expectedSampleId = (file: File) => expected.get(file);

const rules: [string, RegExp][] = [
  ['Kick', /\b(kicks?|bd|bass drum)\b/], ['Snare', /\b(snares?|snr|sd)\b/],
  ['Hat', /\b(hats?|hi ?hats?|hh|chh|ohh|closed ?hat|open ?hat)\b/],
  ['Clap', /\b(claps?|handclaps?)\b/], ['Percussion', /\b(perc(ussion)?|toms?|shakers?|rim(shots?)?|congas?|bongos?)\b/],
  ['Cymbal', /\b(cymbals?|crash(es)?|ride|splash)\b/], ['Bass', /\bbass(es)?\b(?! drum)/],
  ['Vocal', /\b(vox|vocals?|voices?|acapella)\b/], ['FX', /\b(s?fx|effects?|risers?|sweeps?|impacts?|foley)\b/],
  ['Synth', /\b(synths?|pads?|plucks?|leads?|arps?)\b/], ['Keys', /\b(keys?|pianos?|rhodes|organs?)\b/],
  ['Guitar', /\b(guitars?|gtr)\b/], ['Loop', /\b(loops?|breaks?|breakbeats?)\b/],
  ['One-shot', /\bone ?shots?\b/],
];

// Filename and pack labels are suggestions only. Never infer a musical
// setting from a bare pack number or silently retune a patch.
export function suggestTags(path: string) {
  const cleaned = path.replace(/\.wav$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[/_.-]+/g, ' ');
  const words = cleaned.toLowerCase().replace(/([a-z])\d+\b/g, '$1');
  const tags = rules.filter(([, rule]) => rule.test(words)).map(([label]) => label);
  const bpm = cleaned.match(/\b(?:(\d{2,3})\s*bpm|bpm\s*(\d{2,3}))\b/i);
  if (bpm) {
    const n = Number(bpm[1] ?? bpm[2]);
    if (n >= 30 && n <= 300) tags.push(n + ' BPM');
  }
  const key = cleaned.match(/(?:^|\s)([A-Ga-g])([#b]?)(?:\s*(maj(?:or)?|min(?:or)?|m)|([0-8]))(?=\s|$)/i);
  if (key) tags.push(key[1].toUpperCase() + key[2] + (key[4] ?? (key[3].toLowerCase().startsWith('maj') ? ' maj' : ' min')));
  return tags;
}
export const soundName = (path: string) => path.split('/').pop()!.replace(/\.wav$/i, '');
export function cachedSound(record: SampleFile): Sound {
  return { id: record.id, path: record.file.name, collection: 'Imported', frames: record.frames,
    channels: record.channels, rate: record.rate, size: record.file.size, modified: record.file.lastModified, load: async () => record.file };
}
export function serverSound(row: ServerSound, request: ServerSamples): Sound {
  return { ...row, modified: 0, collection: 'Server', load: async signal => {
    const { id, index, generation, size, path } = row;
    if (!Number.isSafeInteger(size) || size <= 0 || size > 257 * 1024 ** 2) throw new Error('Invalid WAV size.');
    const chunks: BlobPart[] = [];
    for (let offset = 0; offset < size;) {
      signal?.throwIfAborted();
      const { hex } = await request<{ hex: string }>({ action: 'read', index, generation, id, offset });
      if (!hex || hex.length % 2 || hex.length > 262144 || hex.length > 2 * (size - offset) || /[^0-9a-f]/.test(hex))
        throw new Error('Invalid WAV transfer.');
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      chunks.push(bytes);
      offset += bytes.length;
    }
    return new File(chunks, path.split('/').pop()!, { type: 'audio/wav' });
  } };
}

export interface CatalogRow extends Sound { tags: string[]; favorite: boolean; aliases: string[] }
export function catalogRows(sounds: Sound[], edits: Record<string, Annotation>, collection: string) {
  const grouped = new Map<string, CatalogRow>();
  for (const sound of sounds) {
    if (collection && sound.collection !== collection) continue;
    const old = grouped.get(sound.id);
    if (old) {
      if (!old.aliases.includes(sound.path)) old.aliases.push(sound.path);
      if ((!old.load && sound.load) || sound.collection === 'Imported') old.load = sound.load;
      continue;
    }
    const edit = edits[sound.id];
    grouped.set(sound.id, { ...sound, favorite: !!edit?.favorite, tags: edit?.tags ?? suggestTags(sound.path), aliases: [sound.path] });
  }
  return [...grouped.values()].sort((a, b) => soundName(a.path).localeCompare(soundName(b.path)));
}

export function searchRows(rows: CatalogRow[], query: string, tag: string, favorites: boolean) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return rows.filter(r => {
    if (favorites && !r.favorite || tag && !r.tags.includes(tag)) return false;
    if (!words.length) return true;
    const text = [...r.aliases, ...r.tags, r.collection].join(' ').toLowerCase();
    return words.every(w => text.includes(w));
  });
}
