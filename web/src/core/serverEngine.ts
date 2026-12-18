import type { Event, Request, Response } from './protocol';
import type { ConnectionStatus, SampleInfo, Transport } from './transport';
import { LocalEngineTransport } from './localEngine';
import { WsTransport } from './wsTransport';

// The server owns the shared document. A control-only server gets a local
// follower; a live server also owns playback and receives requests directly.
export class ServerEngineTransport implements Transport {
  readonly kind = 'server-engine';
  private local?: Transport;
  private status_: ConnectionStatus = 'idle';
  private events = new Set<(event: Event) => void>();
  private statuses = new Set<(status: ConnectionStatus) => void>();
  private capabilities: Record<string, unknown> = {};
  private removeRemoteEvents?: () => void;
  private closing = false;

  constructor(private readonly remote: Transport,
    private readonly createFollower: (upstream: Transport) => Transport = upstream => new LocalEngineTransport(undefined, undefined, upstream)) {}

  static websocket(url: string, context?: AudioContext) {
    return new ServerEngineTransport(new WsTransport(url), upstream => new LocalEngineTransport(context, undefined, upstream));
  }

  get status() { return this.status_; }
  get audio() { return this.local?.audio; }
  private setStatus(status: ConnectionStatus) {
    if (status === this.status_) return;
    this.status_ = status;
    for (const handler of this.statuses) handler(status);
  }
  onStatus(handler: (status: ConnectionStatus) => void) { this.statuses.add(handler); return () => this.statuses.delete(handler); }
  onEvent(handler: (event: Event) => void) { this.events.add(handler); return () => this.events.delete(handler); }
  private emit = (event: Event) => { for (const handler of this.events) handler(event); };

  async connect() {
    this.setStatus('connecting');
    this.remote.onStatus(status => {
      if (status === 'closed' || status === 'error') {
        this.setStatus(status);
        if (!this.closing) void this.close().catch(() => {});
      }
    });
    try {
      await this.remote.connect();
      const hello = await this.remote.request({ v: 1, kind: 'request', requestId: 'server-capabilities', method: 'hello' });
      if (!hello.ok) throw new Error(hello.error?.message || 'Server handshake failed');
      if (this.closing) throw new Error('Server connection closed during startup');
      this.capabilities = hello.result as Record<string, unknown>;
      if (!(this.capabilities.audio as { live?: boolean } | undefined)?.live) {
        this.local = this.createFollower(this.remote);
        this.local.onEvent(this.emit);
        this.local.onStatus(status => {
          if (status === 'error') { this.setStatus(status); if (!this.closing) void this.close().catch(() => {}); }
        });
        await this.local.connect();
        if (this.closing) { await this.local.close(); throw new Error('Server connection closed during startup'); }
      } else this.removeRemoteEvents = this.remote.onEvent(this.emit);
      this.setStatus('connected');
    } catch (error) {
      await this.close();
      this.setStatus('error');
      throw error;
    }
  }

  private uploadSequence = 0;
  async restoreSample(file: Blob) { return this.local?.restoreSample?.(file); }
  async releaseSample(id: string) { return this.local?.releaseSample?.(id) ?? false; }
  async importSample(file: Blob): Promise<SampleInfo> {
    if (!this.capabilities.sampleUpload) throw new Error('Open the editor on the local server to import WAV files.');
    if (!file.size || file.size > 257 * 1024 * 1024) throw new Error('Empty or oversized WAV.');
    // Validate the follower budget first. Only an explicit file drop/pick can
    // send bytes to the server. Never resolve a remote ID by uploading a cache entry.
    const local = await this.local?.importSample?.(file);
    const digits = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
    const size = 128 * 1024;
    for (let offset = 0; offset < file.size; offset += size) {
      const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
      const final = offset + bytes.length === file.size;
      const response = await this.remote.request({ v: 1, kind: 'request', method: 'sample.upload',
        requestId: 'upload-' + ++this.uploadSequence, params: { offset, final, hex: Array.from(bytes, b => digits[b]).join('') } });
      if (!response.ok) throw new Error(response.error?.message ?? 'WAV upload failed.');
      if (final) {
        const info = response.result as SampleInfo;
        if (local && local.id !== info.id) throw new Error('Server and browser decoded different samples.');
        return info;
      }
    }
    throw new Error('Incomplete WAV upload.');
  }

  async request(request: Request): Promise<Response> {
    if (request.method === 'asset.put' && this.local) {
      const response = await this.remote.request(request);
      if (!response.ok) return response;
    }
    // Host services live outside the replicated engine protocol.
    if (request.method.startsWith('library.') || request.method === 'device.list') return this.remote.request(request);
    const response = await (this.local ?? this.remote).request(request);
    if (request.method === 'hello' && response.ok && this.local)
      return { ...response, result: { ...this.capabilities, ...response.result as object, midi: { native: false, reason: 'MIDI runs in this browser.' } } };
    return response;
  }

  async close() {
    if (this.closing) return;
    this.closing = true;
    this.removeRemoteEvents?.();
    try { await this.local?.close(); }
    finally { await this.remote.close(); this.setStatus('closed'); }
  }
}
