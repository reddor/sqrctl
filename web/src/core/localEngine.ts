import type { Request, Response, Event } from './protocol';
import type { Transport, ConnectionStatus, AudioControl, SampleInfo, SoundPreview } from './transport';

// Minimal shape of the compiled host module (hosts/wasm/host.mjs). We load it
// as a plain module from the served /engine/ tree so its own relative imports
// resolve; it is intentionally not part of the app bundle.
interface SqrctlHost {
  preview(action: SoundPreview): Promise<void>;
  importSample(file: Blob): Promise<SampleInfo>;
  releaseSample(id: string): Promise<boolean>;
  request(method: string, params?: unknown, session?: string): Promise<unknown>;
  start(opts?: { audible?: boolean }): Promise<void>;
  stop(): Promise<void>;
  stats(): Promise<{ frames: number; peak: number; ready: boolean }>;
  close(): Promise<void>;
  addEventListener(type: string, handler: (e: CustomEvent) => void): void;
  removeEventListener(type: string, handler: (e: CustomEvent) => void): void;
}

// Transport that binds the engine into the page as a control worker + an
// AudioWorklet running the WASM renderer. This is the "local engine" path and
// the one used for testing. It reuses the project's tested host binding.
export class LocalEngineTransport implements Transport {
  readonly kind = 'local-engine';
  private status_: ConnectionStatus = 'idle';
  private host?: SqrctlHost;
  private eventHandlers = new Set<(e: Event) => void>();
  private statusHandlers = new Set<(s: ConnectionStatus) => void>();

  constructor(
    private readonly audioContext?: AudioContext,
    private readonly moduleUrl: string = `${import.meta.env.BASE_URL}engine/hosts/wasm/host.mjs`,
    private readonly upstream?: Transport,
  ) {}

  get status() {
    return this.status_;
  }

  async connect(): Promise<void> {
    this.setStatus('connecting');
    const mod = (await import(/* @vite-ignore */ this.moduleUrl)) as {
      SqrctlHost: new () => never;
      // create is a static async method; expose via a factory.
      create?: (opts?: { context?: AudioContext }) => Promise<SqrctlHost>;
    };
    // The host exposes a static async create(); the ES module import returns the class.
    const create = (mod.SqrctlHost as unknown as {
      create: (opts?: { context?: AudioContext; upstream?: Transport }) => Promise<SqrctlHost>;
    }).create;
    const host = await create({ context: this.audioContext, upstream: this.upstream });
    if (this.status_ === 'closed') { await host.close(); throw new Error('Engine connection closed during startup'); }
    this.host = host;
    this.host.addEventListener('error', () => this.setStatus('error'));
    // Forward engine events (state.*, runtime.*, status) to listeners. Responses
    // are already correlated by the host's request() promise, so we ignore them.
    this.host.addEventListener('message', (e) => {
      const message = e.detail?.message as (Response | Event) | undefined;
      if (message?.kind === 'event') this.dispatchEvent(message as Event);
    });
    this.setStatus('connected');
  }

  async request(req: Request): Promise<Response> {
    if (!this.host) {
      return {
        v: 1,
        kind: 'response',
        requestId: req.requestId,
        ok: false,
        error: { code: 'transport', message: 'Not connected' },
      };
    }
    try {
      const result = await this.host.request(req.method, req.params ?? {}, req.session ?? 'client');
      return { v: 1, kind: 'response', requestId: req.requestId, ok: true, result };
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'unknown';
      const message = error instanceof Error ? error.message : String(error);
      return {
        v: 1,
        kind: 'response',
        requestId: req.requestId,
        ok: false,
        error: { code, message },
      };
    }
  }

  onEvent(handler: (e: Event) => void) {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  onStatus(handler: (s: ConnectionStatus) => void) {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  async importSample(file: Blob) {
    if (!this.host) throw new Error('Engine disconnected.');
    return this.host.importSample(file);
  }
  async releaseSample(id: string) { return this.host?.releaseSample(id) ?? false; }
  restoreSample(file: Blob) { return this.importSample(file); }

  get audio(): AudioControl {
    return {
      preview: action => this.host?.preview(action) ?? Promise.reject(new Error('Engine disconnected.')),
      start: (opts) => this.host?.start(opts) ?? Promise.resolve(),
      stop: () => this.host?.stop() ?? Promise.resolve(),
      // The host keeps audio muted until start({ audible: true }); approximate
      // the audible toggle by stopping and restarting.
      setAudible: async (value) => {
        if (value) await this.host?.start({ audible: true });
        else await this.host?.start({ audible: false });
      },
      stats: async () => this.host?.stats() ?? { frames: 0, peak: 0, ready: false },
    };
  }

  private dispatchEvent(event: Event) {
    for (const handler of this.eventHandlers) handler(event);
  }

  private setStatus(status: ConnectionStatus) {
    if (this.status_ === status) return;
    this.status_ = status;
    for (const handler of this.statusHandlers) handler(status);
  }

  async close() {
    this.setStatus('closed');
    try { await this.host?.close(); }
    finally { this.host = undefined; }
  }
}
