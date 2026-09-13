import { describe, it, expect, vi, afterEach } from 'vitest';
import { WsTransport } from '../src/core/wsTransport';
import type { Request } from '../src/core/protocol';

class Socket {
  onopen?: () => void;
  onerror?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  sent: string[] = [];
  send(text: string) { this.sent.push(text); }
  close() { this.onclose?.(); }
}
const req: Request = { v: 1, kind: 'request', requestId: 'r-1', method: 'snapshot' };
afterEach(() => vi.useRealTimers());
describe('WebSocket failure recovery', () => {
  it('times out silent requests and accepts later responses without leaking timers', async () => {
    vi.useFakeTimers(); const socket = new Socket(); const transport = new WsTransport('ws://example.test', () => socket as unknown as WebSocket, 100);
    const connection = transport.connect(); socket.onopen!(); await connection;
    const pending = transport.request(req); await vi.advanceTimersByTimeAsync(101);
    expect(await pending).toMatchObject({ ok: false, error: { message: expect.stringContaining('timed out') } });
    socket.onmessage!({ data: JSON.stringify({ kind: 'response', requestId: 'r-1', ok: true }) });
    expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects pending requests on disconnect and creates a new socket on reconnect', async () => {
    const sockets: Socket[] = [];
    const transport = new WsTransport('ws://example.test', () => { const s = new Socket(); sockets.push(s); return s as unknown as WebSocket; });
    const ready = transport.connect(); sockets[0].onopen!(); await ready;
    const pending = transport.request(req); sockets[0].close();
    expect(await pending).toMatchObject({ ok: false }); expect(transport.status).toBe('closed');
    const again = transport.connect(); expect(sockets).toHaveLength(2); sockets[1].onopen!(); await again;
    expect(transport.status).toBe('connected'); await transport.close();
  });
  it('does not leave a connecting promise hanging if the socket closes before opening', async () => {
    const socket = new Socket(); const transport = new WsTransport('ws://example.test', () => socket as unknown as WebSocket);
    const ready = transport.connect(); const rejected = expect(ready).rejects.toThrow(/closed/); socket.close(); await rejected;
  });
});
