import { readPreset, type Preset, type PresetRepository } from './model';
import { stable } from '../editor/history';

export class BrowserPresetRepository implements PresetRepository {
  private database?: Promise<IDBDatabase>;
  constructor(private name = 'sqrctl-presets-v1') {}
  private open() {
    if (!this.database) this.database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('heads', { keyPath: 'id' });
        request.result.createObjectStore('versions', { keyPath: ['id', 'revision'] });
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close older editor tabs to open the preset library.'));
      request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); this.database = undefined; }; resolve(request.result); };
    }).catch((error) => { this.database = undefined; throw error; });
    return this.database;
  }
  async list() {
    const db = await this.open();
    return new Promise<Preset[]>((resolve, reject) => {
      const tx = db.transaction('heads'); const request = tx.objectStore('heads').getAll();
      tx.oncomplete = () => { try { resolve(request.result.map(readPreset)); } catch (error) { reject(error); } };
      tx.onabort = () => reject(tx.error);
    });
  }
  async save(value: Preset, expectedRevision?: string) {
    const preset = readPreset(value), db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['heads', 'versions'], 'readwrite'), heads = tx.objectStore('heads'), versions = tx.objectStore('versions');
      let failure: Error | undefined;
      const abort = (message: string) => { failure = new Error(message); tx.abort(); };
      const head = heads.get(preset.id);
      head.onsuccess = () => {
        if (head.result && stable(head.result) === stable(preset)) return;
        if (head.result?.revision !== expectedRevision) return abort('The preset changed in another editor. Refresh the library before saving.');
        const previous = versions.get([preset.id, preset.revision]);
        previous.onsuccess = () => {
          if (previous.result && stable(previous.result) !== stable(preset)) return abort('This preset revision already has different contents.');
          versions.put(preset); heads.put(preset);
        };
      };
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(failure ?? tx.error ?? new Error('Could not save preset.'));
    });
  }
  async remove(id: string, expectedRevision: string) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('heads', 'readwrite'), store = tx.objectStore('heads'); let failure: Error | undefined;
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result?.revision !== expectedRevision) { failure = new Error('The preset changed in another editor. Refresh the library.'); tx.abort(); }
        else store.delete(id);
      };
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(failure ?? tx.error);
    });
  }
}
