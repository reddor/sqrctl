import { EngineError, type Event, type Method, type Request, type Response } from './protocol';
import type { Transport } from './transport';

// A high-level client for one engine session. It correlates request/response
// through the transport and exposes typed convenience methods plus an event
// subscription registry. The UI never touches the transport directly.
export class SqrctlClient {
  private counter = 0;
  private readonly requestPrefix = Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join('-');
  private events = new Map<string, Set<(e: Event) => void>>();

  constructor(
    private readonly transport: Transport,
    readonly session = 'client',
  ) {}

  get status() {
    return this.transport.status;
  }

  connect() {
    return this.transport.connect();
  }

  // Raw request: returns the response `result`, or throws EngineError.
  async request<T = unknown>(
    method: Method,
    params?: unknown,
  ): Promise<T> {
    const requestId = `r-${this.requestPrefix}-${++this.counter}`;
    const req: Request = {
      v: 1,
      kind: 'request',
      requestId,
      method,
      params,
      session: this.session,
    };
    let response: Response;
    try {
      response = await this.transport.request(req);
    } catch (error) {
      throw new EngineError('transport', error instanceof Error ? error.message : String(error));
    }
    if (!response.ok) {
      const { code, message } = response.error ?? { code: 'unknown', message: 'Request failed' };
      throw new EngineError(code, message);
    }
    return response.result as T;
  }

  // Subscribe to a class of engine events; returns an unsubscribe function.
  on(event: string, handler: (e: Event) => void): () => void {
    let set = this.events.get(event);
    if (!set) this.events.set(event, (set = new Set()));
    set.add(handler);
    // Only invoke while the handler is still registered (unsubscribe removes it).
    this.transport.onEvent((e) => {
      if (e.event === event && set.has(handler)) handler(e);
    });
    return () => {
      set?.delete(handler);
    };
  }

  // --- Convenience wrappers over the protocol ---------------------------------

  hello() {
    return this.request('hello');
  }
  types() {
    return this.request('types');
  }
  snapshot() {
    return this.request('snapshot');
  }
  status_() {
    return this.request('status');
  }
  plan() {
    return this.request('plan');
  }
  transaction(operations: unknown[], expectedRevision?: string) {
    return this.request('transaction', {
      operations,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    });
  }
  loadDocument(document: unknown) {
    return this.request('document.load', { document });
  }
  subscribe(target: { kind: 'node' | 'group' | 'document'; id: string }, opts?: { recursive?: boolean }) {
    return this.request('subscribe', { target, ...opts });
  }
  unsubscribe(subscriptionId: string) {
    return this.request('unsubscribe', { subscriptionId });
  }
  schedule(nodeId: string, portId: string, values: number[], frame: string) {
    return this.request('parameter.schedule', { nodeId, portId, values, frame });
  }
  transport_(action: string, extra: Record<string, unknown> = {}) {
    return this.request('transport', { action, ...extra });
  }
  sendMidi(nodeId: string, sequence: string, events: unknown[]) {
    return this.request('midi.send', { nodeId, sequence, events });
  }

  close() {
    return this.transport.close();
  }
}
