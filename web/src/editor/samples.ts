import type { SampleInfo, Transport } from '../core/transport';
import type { EngineNode } from './types';
import { expectedSampleId } from './sampleCatalog';

export type SampleFile = SampleInfo & { file: File; cached: boolean };
export type SampleTarget = { id: string } | { parent: string; position: [number, number] };
export type Point = 'startFrame' | 'endFrame' | 'loopStart' | 'loopEnd';
export type Region = Record<Point, number>;
export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

export function regionOf(data: EngineNode['data'], frames: number): Region {
  const startFrame = Number(data.startFrame ?? 0), endFrame = Number(data.endFrame ?? frames);
  return { startFrame, endFrame, loopStart: Number(data.loopStart ?? startFrame), loopEnd: Number(data.loopEnd ?? endFrame) };
}

// The two trim handles can move across loop points. Keep at least one source
// frame and let an edge-aligned loop follow the corresponding trim handle.
export function movePoint(r: Region, key: Point, frame: number, frames: number): Region {
  const next = { ...r };
  const n = Math.round(frame);
  if (key === 'startFrame') {
    next.startFrame = clamp(n, 0, r.endFrame - 1);
    next.loopStart = r.loopStart === r.startFrame ? next.startFrame : Math.max(r.loopStart, next.startFrame);
    next.loopEnd = Math.max(r.loopEnd, next.loopStart + 1);
  } else if (key === 'endFrame') {
    next.endFrame = clamp(n, r.startFrame + 1, frames);
    next.loopEnd = r.loopEnd === r.endFrame ? next.endFrame : Math.min(r.loopEnd, next.endFrame);
    next.loopStart = Math.min(r.loopStart, next.loopEnd - 1);
  } else if (key === 'loopStart') next.loopStart = clamp(n, r.startFrame, r.loopEnd - 1);
  else next.loopEnd = clamp(n, r.loopStart + 1, r.endFrame);
  return next;
}

export function assignSample(data: EngineNode['data'], sample: SampleInfo) {
  // Relinking the same content must preserve exact trims. For a different
  // source keep performance settings and use the new file's entire duration.
  return data.asset === sample.id ? data : { ...data, asset: sample.id, ...regionOf({}, sample.frames) };
}

function cacheFile(id: string, file?: SampleFile): Promise<SampleFile | undefined>;
function cacheFile(): Promise<SampleFile[]>;
function cacheFile(id?: string, file?: SampleFile): Promise<SampleFile | SampleFile[] | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sqrctl-samples', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('wav');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('wav', file ? 'readwrite' : 'readonly');
        const store = tx.objectStore('wav');
        const operation = !id ? store.getAll() : file ? store.put(file, id) : store.get(id);
        tx.oncomplete = () => resolve(file ?? operation.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}
export const cachedSamples = () => cacheFile();

export function sampleIds(nodes: Pick<EngineNode, 'type' | 'data'>[]) {
  const assets = nodes.flatMap(n => n.type === 'sample' ? [n.data?.asset] :
    n.type === 'sequencer.wave' && Array.isArray(n.data?.patterns) ? n.data.patterns.map(p => p?.asset) : []);
  return new Set(assets.filter((id): id is string => typeof id === 'string' && /^sha256:[0-9a-f]{64}$/.test(id)));
}

// Files, decoded residency and patch history have different lifetimes. Keep
// only descriptors and browser file handles here. PCM belongs to the engine.
export class SampleSession {
  private resident = new Set<string>();
  private files = new Map<string, SampleFile>();
  constructor(private transport: Transport, private publish: (files: Map<string, SampleFile>) => void) {}

  private async evictUnused(keep: Set<string>) {
    if (!this.transport.releaseSample) return;
    for (const id of this.resident) {
      if (!keep.has(id) && await this.transport.releaseSample(id)) this.resident.delete(id);
    }
  }

  async import(file: File, nodes: EngineNode[]) {
    if (!this.transport.importSample) throw new Error('Sample import is unavailable on this engine.');
    await this.evictUnused(sampleIds(nodes));
    const info = await this.transport.importSample(file);
    this.resident.add(info.id);
    const expected = expectedSampleId(file);
    if (expected && info.id !== expected) {
      await this.evictUnused(sampleIds(nodes));
      throw new Error('The audio changed since the scan. Rescan the folder before using this sound.');
    }
    const record = { ...info, file, cached: true };
    record.cached = await cacheFile(info.id, record).then(() => true, () => false);
    this.files.set(info.id, record);
    this.publish(new Map(this.files));
    return info;
  }

  async restore(nodes: Pick<EngineNode, 'type' | 'data'>[], current: EngineNode[] = []) {
    const ids = sampleIds(nodes);
    if (!ids.size) return;
    const pending = [...ids].filter(id => !this.resident.has(id));
    if (!pending.length) return;
    await this.evictUnused(new Set([...ids, ...sampleIds(current)]));
    for (const id of pending) {
      const record = this.files.get(id) ?? await cacheFile(id).catch(() => undefined);
      if (!record) {
        if (this.transport.kind === 'local-engine')
          throw new Error('Missing sample ' + id.slice(7, 19) + '. Import the original WAV in Patch, then reopen the project.');
        continue;
      }
      // Restores may be triggered by an untrusted document. No network uploads.
      const info = await this.transport.restoreSample?.(record.file) ?? record;
      if (info.id !== id) throw new Error('Cached WAV does not match the sample ID.');
      this.resident.add(id);
      this.files.set(id, record);
    }
    this.publish(new Map(this.files));
  }
}
