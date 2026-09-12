import { describe, it, expect, vi } from 'vitest';
import { SqrctlClient } from '../src/core/client';
import type { Request, Response, Event } from '../src/core/protocol';
import type { Transport, ConnectionStatus } from '../src/core/transport';

// A controllable in-memory transport. It answers requests from a table and can
// push events, so the client's request/response correlation and event routing
// can be verified without an engine, audio, or network.
class MockTransport implements Transport {
  readonly kind = 'mock';
  status: ConnectionStatus = 'idle';
  private eventHandlers = new Set<(e: Event) => void>();
  private statusHandlers = new Set<(s: ConnectionStatus) => void>();
  responses: Record<string, Response> = {};
  calls: Request[] = [];

  async connect() {
    this.status = 'connected';
    for (const h of this.statusHandlers) h('connected');
  }
  async request(req: Request): Promise<Response> {
    this.calls.push(req);
    const canned = this.responses[req.method];
    if (canned) return canned;
    const fallback: Response = { v: 1, kind: 'response', requestId: req.requestId, ok: true, result: {} };
    return fallback;
  }
  onEvent(handler: (e: Event) => void) {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }
  onStatus(handler: (s: ConnectionStatus) => void) {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }
  async close() {
    this.status = 'closed';
  }
  emit(event: Event) {
    for (const h of this.eventHandlers) h(event);
  }
}

describe('SqrctlClient', () => {
  it('correlates a request and returns its result', async () => {
    const transport = new MockTransport();
    transport.responses.hello = {
      v: 1,
      kind: 'response',
      requestId: 'r-1',
      ok: true,
      result: { protocol: 1, role: 'master', epoch: 'e', revision: '0', limits: { nodes: 512 } },
    };
    const client = new SqrctlClient(transport);
    const hello = await client.hello();
    expect(hello).toMatchObject({ role: 'master', protocol: 1 });
  });

  it('rejects a non-ok response with an EngineError', async () => {
    const transport = new MockTransport();
    transport.responses.transaction = {
      v: 1,
      kind: 'response',
      requestId: 'r-1',
      ok: false,
      error: { code: 'conflict', message: 'Document revision changed' },
    };
    const client = new SqrctlClient(transport);
    await expect(client.transaction([])).rejects.toThrow(/revision changed/i);
    expect(transport.calls[0].method).toBe('transaction');
  });

  it('routes engine events to subscribers by type', async () => {
    const transport = new MockTransport();
    const client = new SqrctlClient(transport);
    const handler = vi.fn();
    const off = client.on('state.changed', handler);
    transport.emit({
      v: 1,
      kind: 'event',
      event: 'state.changed',
      subscriptionId: 's-1',
      patch: [],
    });
    expect(handler).toHaveBeenCalledOnce();
    off();
    transport.emit({ v: 1, kind: 'event', event: 'state.changed', patch: [] });
    expect(handler).toHaveBeenCalledOnce(); // unsubscribed: no more calls
  });

  it('attaches the session id to requests', async () => {
    const transport = new MockTransport();
    const client = new SqrctlClient(transport, 'client-7');
    await client.snapshot();
    expect(transport.calls[0].session).toBe('client-7');
    expect(transport.calls[0].requestId).toBeDefined();
  });
});
