import { afterEach, describe, expect, it, vi } from 'vitest';
import { guessWsUrl, resolveConfig } from '../src/core/config';

afterEach(() => vi.unstubAllGlobals());
describe('WebSocket endpoint defaults', () => {
  it('uses the page host and port with the matching secure protocol', () => {
    vi.stubGlobal('location', new URL('http://localhost:5199/editor/'));
    expect(guessWsUrl()).toBe('ws://localhost:5199/sqrctl');
    vi.stubGlobal('location', new URL('https://studio.example:8443/editor/'));
    expect(guessWsUrl()).toBe('wss://studio.example:8443/sqrctl');
    expect(guessWsUrl('/sqrctl')).toBe('wss://studio.example:8443/sqrctl');
    expect(guessWsUrl('wss://engine.example/custom')).toBe('wss://engine.example/custom');
  });
});

describe('engine mode configuration', () => {
  const setup = (config = {}, url = 'https://studio.example/') => {
    vi.stubGlobal('location', new URL(url));
    vi.stubGlobal('window', { SQRCTL_CONFIG: config });
    const fetch = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('defaults to local mode when no server is configured or reachable', async () => {
    const fetch = setup();
    expect((await resolveConfig()).localEngine).not.toBe(false);
    fetch.mockRejectedValue(new Error('offline'));
    expect((await resolveConfig()).localEngine).not.toBe(false);
  });

  it('uses a served WebSocket URL without requiring a redundant mode flag', async () => {
    setup().mockResolvedValue({ ok: true, json: async () => ({ wsUrl: 'wss://engine.example/sqrctl' }) });
    expect(await resolveConfig()).toEqual({ wsUrl: 'wss://engine.example/sqrctl', localEngine: false });
  });

  it('honors explicitly local and remote modes before the served config', async () => {
    const fetch = setup({ localEngine: true });
    expect((await resolveConfig()).localEngine).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    setup({ localEngine: false });
    expect((await resolveConfig()).localEngine).toBe(false);
  });

  it('supports a same-origin server configured without a URL', async () => {
    setup().mockResolvedValue({ ok: true, json: async () => ({ localEngine: false }) });
    expect((await resolveConfig()).localEngine).toBe(false);
  });

  it('keeps explicit endpoints and query URLs ahead of the served config', async () => {
    const fetch = setup({ wsUrl: 'wss://engine.example/one' }, 'https://studio.example/?wsUrl=wss://engine.example/two');
    expect(await resolveConfig()).toEqual({ wsUrl: 'wss://engine.example/one', localEngine: false });
    expect(fetch).not.toHaveBeenCalled();
    setup({}, 'https://studio.example/?wsUrl=wss://engine.example/two');
    expect(await resolveConfig()).toEqual({ wsUrl: 'wss://engine.example/two', localEngine: false });
  });
});
