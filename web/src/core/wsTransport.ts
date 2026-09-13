import type { Request, Response, Event } from './protocol';
import type { Transport, ConnectionStatus } from './transport';

// Transport that speaks the SQRCTL protocol over a WebSocket. This targets a
// native server (the `sqrctl` binary wrapped by scripts/ws-bridge, or a future
// WebSocket host). Request/response correlation is done here by matching the
// response's requestId to the pending request.
export type WebSocketFactory = (url: string) => WebSocket;

// Transport that speaks the SQRCTL protocol over a WebSocket. This targets a
// native server (the `sqrctl` binary wrapped by scripts/ws-bridge, or a future
// WebSocket host). Request/response correlation is done here by matching the
// response's requestId to the pending request.
export class WsTransport implements Transport {
  readonly kind = 'websocket';
  private ws?: WebSocket;
  private pending = new Map<string, (r: Response) => void>();
  private eventHandlers = new Set<(e: Event) => void>();
  private statusHandlers = new Set<(s: ConnectionStatus) => void>();
  private status_: ConnectionStatus = 'idle';
  private connectPromise?: Promise<void>;

  // The factory is injectable so tests (and non-browser runtimes) can supply a
  // real WebSocket implementation; the default is the global WebSocket.
  constructor(
    private readonly url: string,
    private readonly factory: WebSocketFactory = (u) => new WebSocket(u),
    private readonly timeoutMs = 10000,
  ) {}

  get status() {
    return this.status_;
  }

  connect() {
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise<void>((resolve, reject) => {
      try {
        this.ws = this.factory(this.url);
      } catch (error) {
        this.setStatus('error');
        reject(error);
        return;
      }
      this.setStatus('connecting');
      const socket = this.ws;
      const timer = setTimeout(() => { this.setStatus('error'); reject(new Error('WebSocket connection timed out')); socket.close(); }, this.timeoutMs);
      this.ws.onopen = () => {
        clearTimeout(timer);
        if (this.ws !== socket) return;
        this.setStatus('connected');
        resolve();
      };
      this.ws.onmessage = (msg) => this.onMessage(msg.data as string);
      this.ws.onerror = () => {
        clearTimeout(timer);
        if (this.ws !== socket) return;
        this.setStatus('error');
        reject(new Error('WebSocket error'));
        socket.close();
      };
      this.ws.onclose = () => {
        clearTimeout(timer);
        if (this.ws !== socket) return;
        this.connectPromise = undefined;
        reject(new Error('WebSocket connection closed'));
        this.setStatus('closed');
        // Reject outstanding requests so callers don't hang.
        for (const [id, resolveOne] of this.pending) {
          this.pending.delete(id);
          resolveOne({
            v: 1,
            kind: 'response',
            requestId: id,
            ok: false,
            error: { code: 'transport', message: 'Connection closed' },
          });
        }
      };
    }).catch((error) => { this.connectPromise = undefined; throw error; });
    return this.connectPromise;
  }

  request(req: Request): Promise<Response> {
    if (!this.ws || this.status_ !== 'connected') {
      return Promise.resolve({
        v: 1,
        kind: 'response',
        requestId: req.requestId,
        ok: false,
        error: { code: 'transport', message: 'Not connected' },
      });
    }
    return new Promise((resolve) => {
      const finish = (response: Response) => { clearTimeout(timer); this.pending.delete(req.requestId); resolve(response); };
      const failure = (message: string): Response => ({ v: 1, kind: 'response', requestId: req.requestId, ok: false, error: { code: 'transport', message } });
      const timer = setTimeout(() => {
        finish(failure('Engine request timed out. Reconnect to check the patch before retrying.'));
        this.setStatus('error'); this.ws?.close();
      }, this.timeoutMs);
      this.pending.set(req.requestId, finish);
      try { this.ws!.send(JSON.stringify(req)); }
      catch (error) { finish(failure(error instanceof Error ? error.message : String(error))); }
    });
  }

  onEvent(handler: (e: Event) => void) {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  onStatus(handler: (s: ConnectionStatus) => void) {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  private onMessage(raw: string) {
    let message: Response | Event;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;
    if (message.kind === 'response') {
      const resolve = this.pending.get((message as Response).requestId ?? '');
      if (resolve) {
        this.pending.delete((message as Response).requestId ?? '');
        resolve(message as Response);
      }
    } else if (message.kind === 'event') {
      for (const handler of this.eventHandlers) handler(message as Event);
    }
  }

  private setStatus(status: ConnectionStatus) {
    if (this.status_ === status) return;
    this.status_ = status;
    for (const handler of this.statusHandlers) handler(status);
  }

  async close() {
    this.setStatus('closed');
    this.ws?.close();
  }
}
