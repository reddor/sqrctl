import { describe, expect, it, vi } from 'vitest';
import type { Event, Request } from '../src/core/protocol';
import type { ConnectionStatus, Transport } from '../src/core/transport';
import { ServerEngineTransport } from '../src/core/serverEngine';

function transport(live: boolean, audio = false) {
  const events = new Set<(event: Event) => void>(), statuses = new Set<(status: ConnectionStatus) => void>();
  const t = {
    kind: 'test', status: 'connected' as ConnectionStatus,
    connect: vi.fn(async () => {}), close: vi.fn(async () => {}),
    request: vi.fn(async (request: Request) => ({ v: 1 as const, kind: 'response' as const, requestId: request.requestId, ok: true,
      result: request.method === 'hello' ? { audio: { live }, role: audio ? 'slave' : 'master', library: { id: 'shared' } } : {} })),
    onEvent(handler: (event: Event) => void) { events.add(handler); return () => events.delete(handler); },
    onStatus(handler: (status: ConnectionStatus) => void) { statuses.add(handler); return () => statuses.delete(handler); },
    audio: audio ? { preview: vi.fn(async () => {}), start: vi.fn(async () => {}), stop: vi.fn(async () => {}), setAudible: vi.fn(async () => {}), stats: vi.fn(async () => ({ frames: 0, peak: 0, ready: true })) } : undefined,
    emit(event: Event) { events.forEach(handler => handler(event)); },
    disconnect() { statuses.forEach(handler => handler('closed')); },
  };
  return t;
}
const request = (method: Request['method']): Request => ({ v: 1, kind: 'request', requestId: method, method });

describe('server audio ownership', () => {
  it('uses the live server directly without creating browser audio', async () => {
    const remote = transport(true), factory = vi.fn();
    const engine = new ServerEngineTransport(remote, factory);
    const event = vi.fn(); engine.onEvent(event);
    await engine.connect();
    expect(factory).not.toHaveBeenCalled(); expect(engine.audio).toBeUndefined();
    await engine.request(request('transport'));
    expect(remote.request).toHaveBeenLastCalledWith(request('transport'));
    remote.emit({ v: 1, kind: 'event', event: 'state.changed' }); expect(event).toHaveBeenCalledOnce();
    await engine.close(); expect(remote.close).toHaveBeenCalledOnce();
  });
  it('creates a follower for control-only servers and exposes local audio and events', async () => {
    const remote = transport(false), local = transport(false, true), factory = vi.fn((_upstream: Transport) => local);
    const engine = new ServerEngineTransport(remote, factory);
    const event = vi.fn(); engine.onEvent(event);
    await engine.connect();
    expect(factory).toHaveBeenCalledWith(remote); expect(engine.audio).toBe(local.audio);
    for (const method of ['transaction', 'midi.send', 'transport', 'parameter.schedule', 'monitor.read', 'status'] as const)
      await engine.request(request(method));
    expect(remote.request).toHaveBeenCalledTimes(1);
    expect(local.request).toHaveBeenCalledTimes(6);
    expect(await engine.request(request('hello'))).toMatchObject({ result: { role: 'slave', library: { id: 'shared' }, midi: { native: false } } });
    remote.emit({ v: 1, kind: 'event', event: 'state.changed' }); expect(event).not.toHaveBeenCalled();
    local.emit({ v: 1, kind: 'event', event: 'state.changed' }); expect(event).toHaveBeenCalledOnce();
    await engine.request(request('library.list')); expect(remote.request).toHaveBeenLastCalledWith(request('library.list'));
    remote.disconnect(); await vi.waitFor(() => expect(local.close).toHaveBeenCalledOnce());
    expect(remote.close).toHaveBeenCalledOnce(); expect(engine.status).toBe('closed');
  });
  it('closes both sides when follower startup fails', async () => {
    const remote = transport(false), local = transport(false, true);
    local.connect.mockRejectedValueOnce(new Error('WASM unavailable'));
    const engine = new ServerEngineTransport(remote, () => local);
    await expect(engine.connect()).rejects.toThrow('WASM unavailable');
    expect(local.close).toHaveBeenCalledOnce(); expect(remote.close).toHaveBeenCalledOnce();
    expect(engine.status).toBe('error');
  });
});
