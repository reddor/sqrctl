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
    expect(fetch).toHaveBeenCalledWith('/sqrctl.config.json', expect.objectContaining({ cache: 'no-store' }));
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
    expect(fetch).toHaveBeenCalled();
    setup({}, 'https://studio.example/?wsUrl=wss://engine.example/two');
    expect(await resolveConfig()).toEqual({ wsUrl: 'wss://engine.example/two', localEngine: false });
  });

  it('keeps deployment menu/services when a query selects another engine', async () => {
    setup({}, 'https://studio.example/app/?wsUrl=wss://engine.example/shared').mockResolvedValue({
      ok: true, json: async () => ({ localEngine: true, menu: { connect: false, openFile: false }, services: { snapshots: '/api/v1/snapshots' }, links: { home: '/' } }),
    });
    expect(await resolveConfig()).toEqual({
      wsUrl: 'wss://engine.example/shared', localEngine: false,
      menu: { connect: false, openFile: false }, services: { snapshots: 'https://studio.example/api/v1/snapshots' }, links: { home: 'https://studio.example/' },
    });
  });

  it('merges injected menu fields and links over served defaults without selecting an engine', async () => {
    setup({ menu: { download: false }, links: { home: '/welcome' } }).mockResolvedValue({
      ok: true, json: async () => ({ wsUrl: '/sqrctl', menu: { connect: true }, links: { source: 'https://code.example/source', home: '/' } }),
    });
    expect(await resolveConfig()).toEqual({
      wsUrl: '/sqrctl', localEngine: false, menu: { connect: true, download: false },
      links: { source: 'https://code.example/source', home: 'https://studio.example/welcome' },
    });
  });

  it('retains query endpoints alongside an injected mode flag', async () => {
    setup({ localEngine: false }, 'https://studio.example/?wsUrl=wss://engine.example/custom');
    expect((await resolveConfig()).wsUrl).toBe('wss://engine.example/custom');
  });

  it('lets a host hide About and offer source export with a resolved service URL', async () => {
    setup().mockResolvedValue({ ok: true, json: async () => ({ menu: { about: false }, services: { sourceExport: '/api/v1/source-export' } }) });
    expect(await resolveConfig()).toEqual({ menu: { about: false }, services: { sourceExport: 'https://studio.example/api/v1/source-export' } });
  });

  it('ignores malformed settings and executable URLs', async () => {
    setup().mockResolvedValue({ ok: true, json: async () => ({ localEngine: 'false', menu: { openFile: 'false', download: false }, services: { snapshots: 'javascript:alert(1)' }, links: { home: 'data:text/html,hello', account: 'https://user:secret@example.com' } }) });
    expect(await resolveConfig()).toEqual({ menu: { download: false } });
    setup().mockResolvedValue({ ok: true, json: async () => null });
    expect((await resolveConfig()).localEngine).not.toBe(false);
  });

  it('opens a host-selected same-origin document in its own recovery slot', async () => {
    const fetch = setup({}, 'https://studio.example/app/?config=%2Flaunch.json').mockResolvedValue({
      ok: true, json: async () => ({ localEngine: true, document: { url: '/documents/one', recoveryKey: 'snapshot:one' } }),
    });
    expect((await resolveConfig()).document).toEqual({ url: 'https://studio.example/documents/one', recoveryKey: 'snapshot:one' });
    expect(fetch).toHaveBeenCalledWith('https://studio.example/launch.json', expect.objectContaining({ cache: 'no-store', redirect: 'error' }));
  });

  it('fails explicit unavailable or unsafe launches instead of opening the default project', async () => {
    const fetch = setup({}, 'https://studio.example/app/?config=/missing');
    await expect(resolveConfig()).rejects.toThrow('project link is unavailable');
    fetch.mockRejectedValue(new Error('offline'));
    await expect(resolveConfig()).rejects.toThrow('offline');
    const crossOrigin = setup({}, 'https://studio.example/app/?config=https://other.example/config');
    await expect(resolveConfig()).rejects.toThrow('Invalid configuration URL');
    expect(crossOrigin).not.toHaveBeenCalled();
    for (const document of [{ url: 'https://other.example/project', recoveryKey: 'one' }, { url: '/project', recoveryKey: '../local' }]) {
      setup({}, 'https://studio.example/app/?config=/launch').mockResolvedValue({ ok: true, json: async () => ({ document }) });
      await expect(resolveConfig()).rejects.toThrow('Invalid document launch');
    }
  });

  it('never loads a hosted document over a shared engine', async () => {
    setup({}, 'https://studio.example/app/?config=/launch&wsUrl=wss://engine.example/').mockResolvedValue({
      ok: true, json: async () => ({ localEngine: true, document: { url: '/document', recoveryKey: 'one' } }),
    });
    await expect(resolveConfig()).rejects.toThrow('must open in a local editor');
  });
});
