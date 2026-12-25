import { SqrctlClient } from '../core/client';
import { WsTransport } from '../core/wsTransport';
import { readPreset, type Preset, type PresetRepository } from './model';
import { usePresetLibrary } from './store';

class ServerPresetRepository implements PresetRepository {
  private client: SqrctlClient;
  constructor(readonly url: string, readonly libraryId: string) { this.client = new SqrctlClient(new WsTransport(url)); }
  private async ready() {
    await this.client.connect();
    const info = await this.client.hello() as { library?: { id: string } };
    if (info.library?.id !== this.libraryId) throw new Error('The server library changed or is unavailable. Reconnect to the server.');
    return this.client;
  }
  async list() { const result = await (await this.ready()).request<{ presets: Preset[] }>('library.list'); return result.presets.map(readPreset); }
  async save(preset: Preset, expectedRevision?: string) { await (await this.ready()).request('library.save', { preset, expectedRevision }); }
  async remove(id: string, expectedRevision: string) { await (await this.ready()).request('library.delete', { id, expectedRevision }); }
  close() { void this.client.close(); }
}
let repository: ServerPresetRepository | undefined;
export function discoverServerLibrary(url: string, descriptor: { id: string; name: string }) {
  if (repository?.url === url && repository.libraryId === descriptor.id) return;
  repository?.close(); repository = new ServerPresetRepository(url, descriptor.id);
  const { host, origin } = new URL(url);
  usePresetLibrary.getState().setServer(repository, `${descriptor.name} (${host})`, origin + '/' + descriptor.id);
}
