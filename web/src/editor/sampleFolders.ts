import type { Sound, SoundMeta } from './sampleCatalog';

export interface Folder {
  name: string;
  handle?: FileSystemDirectoryHandle;
  items: SoundMeta[];
}
export interface SourceFile { path: string; file: File }

export function folderStore(name?: string, value?: Folder): Promise<Folder[]> {
  // Only metadata and user-granted directory handles go here. Audio is
  // copied into the existing per-ID cache only when used in a patch.
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('sqrctl-sample-library', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('folders');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('folders', name ? 'readwrite' : 'readonly');
        const store = tx.objectStore('folders');
        const read = name ? undefined : store.getAll();
        if (name) {
          if (value) store.put(value, name);
          else store.delete(name);
        }
        tx.oncomplete = () => resolve(read?.result ?? []);
        tx.onabort = () => reject(tx.error);
      } catch (reason) { reject(reason); }
      finally { db.close(); }
    };
  });
}

export async function* directoryFiles(root: FileSystemDirectoryHandle, signal: AbortSignal, prefix = root.name): AsyncGenerator<SourceFile> {
  const entries = root as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle> };
  for await (const handle of entries.values()) {
    signal.throwIfAborted();
    const path = prefix + '/' + handle.name;
    if (handle.kind === 'directory') yield* directoryFiles(handle, signal, path);
    else if (/\.wav$/i.test(handle.name)) yield { path, file: await handle.getFile() };
  }
}

// Legacy folder drops deliver entries in batches (often just 100 at a time).
export async function* droppedFiles(entries: FileSystemEntry[], signal: AbortSignal): AsyncGenerator<SourceFile> {
  for (const entry of entries) {
    signal.throwIfAborted();
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        yield* droppedFiles(batch, signal);
      }
    } else if (entry.isFile && /\.wav$/i.test(entry.name)) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      yield { path: entry.fullPath.replace(/^\//, ''), file };
    }
  }
}

export function folderSounds(folder: Folder, files?: Map<string, File>): Sound[] {
  return folder.items.map(meta => {
    const file = files?.get(meta.path), handle = folder.handle;
    return { ...meta, collection: folder.name, load: file ? async () => file : !handle ? undefined : async () => {
      const [, ...parts] = meta.path.split('/');
      const name = parts.pop()!;
      let dir = handle;
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const current = await (await dir.getFileHandle(name)).getFile();
      if (current.lastModified !== meta.modified || current.size !== meta.size)
        throw new Error('The source has changed. Rescan the folder.');
      return current;
    } };
  });
}

export async function scanFolder(sources: AsyncIterable<SourceFile> | Iterable<SourceFile>, previous: SoundMeta[],
  signal: AbortSignal, progress: (seen: number, skipped: number) => void) {
  const index = new Map(previous.map(s => [s.path, s]));
  const items: SoundMeta[] = [], files = new Map<string, File>();
  const worker = new Worker(new URL('./sampleScan.worker.ts', import.meta.url), { type: 'module' });
  let seen = 0, skipped = 0;
  try {
    for await (const { path, file } of sources) {
      signal.throwIfAborted();
      if (!/\.wav$/i.test(path)) continue;
      const cached = index.get(path);
      let meta: SoundMeta | null;
      if (cached && cached.modified === file.lastModified && cached.size === file.size) meta = cached;
      else {
        meta = await new Promise<SoundMeta | null>((resolve, reject) => {
          const abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
          worker.onmessage = event => { signal.removeEventListener('abort', abort); resolve(event.data); };
          worker.onerror = () => { signal.removeEventListener('abort', abort); reject(new Error('Could not start the WAV scanner.')); };
          worker.postMessage({ path, file });
        });
      }
      if (meta) { items.push(meta); files.set(path, file); }
      else skipped++;
      if (++seen % 25 === 0) {
        progress(seen, skipped);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    signal.throwIfAborted();
    return { items, files, skipped };
  } finally { worker.terminate(); }
}
