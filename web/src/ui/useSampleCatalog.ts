import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import { cachedSamples, type SampleFile } from '../editor/samples';
import { cachedSound, catalogRows, serverSound, type Annotation, type ServerPage, type Sound } from '../editor/sampleCatalog';
import { directoryFiles, droppedFiles, folderSounds, folderStore, scanFolder, type Folder, type SourceFile } from '../editor/sampleFolders';

const preferences = 'sqrctl.sampleTags.v1';
interface Pack extends Folder { sounds: Sound[] }
type Picker = { showDirectoryPicker?: (options: { mode: 'read' }) => Promise<FileSystemDirectoryHandle> };

function readEdits(): Record<string, Annotation> {
  try { return JSON.parse(localStorage.getItem(preferences) ?? '{}') ?? {}; } catch { return {}; }
}

export function useSampleCatalog(open: boolean) {
  const local = useEditor(s => s.samples), host = useEditor(s => s.serverSamples);
  const [cached, setCached] = useState<SampleFile[]>([]);
  const [packs, setPacks] = useState<Pack[]>([]);
  const [server, setServer] = useState<Sound[]>([]);
  const [collection, setCollection] = useState('');
  const [edits, setEdits] = useState(readEdits);
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);
  const cancel = useRef<AbortController>();
  const fileInput = useRef<HTMLInputElement>(null), directoryInput = useRef<HTMLInputElement>(null);
  const directoryPicker = (window as Picker).showDirectoryPicker;
  const pack = packs.find(p => p.name === collection);
  const busy = !ready || !!progress;
  useEffect(() => {
    let closed = false;
    void folderStore().then(folders => {
      if (!closed) setPacks(folders.map(f => ({ ...f, sounds: folderSounds(f) })));
    }).catch(() => { if (!closed) setNotice('Folder list available for this session only.'); })
      .finally(() => { if (!closed) setReady(true); });
    return () => { closed = true; cancel.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!open) return;
    let closed = false;
    void cachedSamples().then(files => { if (!closed) setCached(files); }).catch(() => {});
    return () => { closed = true; };
  }, [open]);
  useEffect(() => {
    setServer([]);
    setCollection(c => c === 'Server' ? '' : c);
  }, [host]);

  const sounds = useMemo(() => {
    const imported = new Map(cached.map(s => [s.id, s]));
    for (const [id, file] of local) imported.set(id, file);
    return [...packs.flatMap(p => p.sounds), ...server, ...Array.from(imported.values(), cachedSound)];
  }, [local, cached, packs, server]);
  const rows = useMemo(() => catalogRows(sounds, edits, collection), [sounds, edits, collection]);
  const edit = (id: string, value: Annotation) => {
    const next = { ...edits, [id]: { ...edits[id], ...value } };
    setEdits(next);
    try { localStorage.setItem(preferences, JSON.stringify(next)); }
    catch { setNotice('Tag and favorite edits are available for this session only.'); }
  };

  const run = async (action: (signal: AbortSignal) => Promise<void>) => {
    if (busy || cancel.current) return;
    const controller = cancel.current = new AbortController();
    setNotice(''); setProgress('Scanning…');
    try { await action(controller.signal); }
    catch (error) {
      if (controller.signal.aborted) setNotice('Scan canceled. Previous list kept.');
      else if (!(error instanceof DOMException && error.name === 'AbortError')) setNotice(String(error));
    } finally { cancel.current = undefined; setProgress(''); }
  };
  const summary = (count: number, skipped: number, removed = 0) =>
    [count + (count === 1 ? ' WAV' : ' WAVs'), skipped ? skipped + ' skipped' : '', removed ? removed + ' no longer listed' : ''].filter(Boolean).join(' · ');
  async function index(name: string, input: AsyncIterable<SourceFile> | SourceFile[], signal: AbortSignal, handle?: FileSystemDirectoryHandle) {
    const old = packs.find(p => p.name === name);
    const { items, skipped, files } = await scanFolder(input, old?.items ?? [], signal,
      (seen, rejected) => setProgress('Scanning · ' + summary(seen - rejected, rejected)));
    if (!items.length && !old) { setNotice('No supported WAV files found. ' + summary(0, skipped)); return; }
    const folder: Folder = { name, items, handle };
    const next = { ...folder, sounds: folderSounds(folder, files) };
    setPacks(current => [...current.filter(p => p.name !== name), next]);
    setCollection(name);
    setNotice(summary(items.length, skipped, old?.items.filter(s => !files.has(s.path)).length));
    try { await folderStore(name, folder); }
    catch { setNotice('Indexed for this session only. Browser storage unavailable.'); }
  }
  function fromFiles(list: File[]) {
    if (!list.length) return;
    const root = list[0].webkitRelativePath.split('/')[0];
    const name = root ? 'Folder · ' + root : 'Files · ' + list[0].name;
    return run(signal => index(name, list.map(file => ({ path: file.webkitRelativePath || file.name, file })), signal));
  }
  function fromDrop(transfer: DataTransfer) {
    const entries = Array.from(transfer.items).map(i => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
    if (!entries.some(e => e.isDirectory)) return fromFiles(Array.from(transfer.files));
    return run(signal => index('Folder · ' + entries.map(e => e.name).join(', '), droppedFiles(entries, signal), signal));
  }
  function chooseFolder(existing?: Pack) {
    if (!existing?.handle && (!directoryPicker || existing)) { directoryInput.current?.click(); return; }
    return run(async signal => {
      const handle = existing?.handle ?? await directoryPicker!.call(window, { mode: 'read' });
      const grant = handle as FileSystemDirectoryHandle & { requestPermission?: (mode: { mode: 'read' }) => Promise<PermissionState> };
      if (grant.requestPermission && await grant.requestPermission({ mode: 'read' }) !== 'granted')
        throw new Error('Read access is required to scan this folder.');
      let name = 'Folder · ' + handle.name;
      if (existing) name = existing.name;
      else {
        for (let suffix = 2; ; ++suffix) {
          const collision = packs.find(p => p.name === name);
          if (!collision?.handle || await handle.isSameEntry(collision.handle)) break;
          name = 'Folder · ' + handle.name + ' (' + suffix + ')';
        }
      }
      await index(name, directoryFiles(handle, signal), signal, handle);
    });
  }
  const scanServer = () => run(async signal => {
    if (!host) return;
    let page = await host<ServerPage>({ action: 'scan' });
    const result: Sound[] = [];
    do {
      if (signal.aborted) {
        if (page.scanning) await host({ action: 'cancel' });
        signal.throwIfAborted();
      }
      if (page.scanning) {
        setProgress('Server · ' + page.visited + ' checked');
        await new Promise(resolve => setTimeout(resolve, 125));
      }
      const next = await host<ServerPage>({ action: 'list', offset: result.length });
      if (result.length && next.generation !== page.generation) throw new Error('Server list changed. Scan again.');
      page = next;
      if (!page.scanning) result.push(...page.items.map(row => serverSound(row, host)));
    } while (page.scanning || result.length < page.total);
    signal.throwIfAborted();
    if (host !== useEditor.getState().serverSamples) return;
    setServer(result); setCollection('Server'); setNotice(summary(page.total, page.skipped));
  });
  const remove = async () => {
    if (!pack || busy) return;
    setCollection('');
    setPacks(current => current.filter(p => p !== pack));
    setNotice('Folder removed from the list. Files and imported sounds kept.');
    await folderStore(pack.name).catch(() => setNotice('Could not update saved folder list.'));
  };
  return { rows, edit, edits, collection, setCollection, packs, pack, host, server, ready, busy, progress, notice,
    fileInput, directoryInput, fromFiles, fromDrop, chooseFolder, scanServer, remove, cancel: () => cancel.current?.abort() };
}
