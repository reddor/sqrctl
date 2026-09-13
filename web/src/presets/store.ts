import { create } from 'zustand';
import { BrowserPresetRepository } from './repository';
import { builtins } from './builtins';
import { readPreset, type Preset, type PresetRepository } from './model';

export type PresetSource = 'builtin' | 'personal' | 'server';
export interface LibraryEntry { preset: Preset; source: PresetSource }
const personal = new BrowserPresetRepository();
let refreshVersion = 0;
interface LibraryState {
  open: boolean; entries: LibraryEntry[]; error: string | null; loading: boolean;
  server: PresetRepository | null; serverName: string | null;
  setOpen(value: boolean): void;
  refresh(): Promise<void>;
  save(preset: Preset, source: 'personal' | 'server', expectedRevision?: string): Promise<void>;
  remove(entry: LibraryEntry): Promise<void>;
  setServer(server: PresetRepository, name: string): void;
}
export const usePresetLibrary = create<LibraryState>((set, get) => ({
  open: false, entries: builtins.map((preset) => ({ preset, source: 'builtin' })), error: null, loading: false, server: null, serverName: null,
  setOpen(open) { set({ open }); },
  setServer(server, serverName) { set({ server, serverName }); void get().refresh(); },
  async refresh() {
    const version = ++refreshVersion;
    set({ loading: true });
    const server = get().server;
    const results = await Promise.allSettled([personal.list(), server?.list() ?? Promise.resolve([])]);
    if (server !== get().server || version !== refreshVersion) return;
    const entries: LibraryEntry[] = builtins.map((preset) => ({ preset, source: 'builtin' }));
    const errors: string[] = [];
    results.forEach((result, i) => {
      const source = i ? 'server' : 'personal';
      if (result.status === 'fulfilled') entries.push(...result.value.map((preset): LibraryEntry => ({ preset, source })));
      else { errors.push(`${i ? 'Server' : 'Personal'} library: ${String(result.reason)}`); entries.push(...get().entries.filter((entry) => entry.source === source)); }
    });
    set({ entries, loading: false, error: errors.join(' · ') || null });
  },
  async save(value, source, expectedRevision) {
    const repository = source === 'personal' ? personal : get().server;
    if (!repository) throw new Error('No server library is connected.');
    await repository.save(readPreset(value), expectedRevision);
    set({ open: true }); await get().refresh();
  },
  async remove(entry) {
    const repository = entry.source === 'personal' ? personal : entry.source === 'server' ? get().server : null;
    if (!repository) throw new Error('Built-in presets are read-only.');
    await repository.remove(entry.preset.id, entry.preset.revision); await get().refresh();
  },
}));
