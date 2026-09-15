import { afterEach, describe, expect, it, vi } from 'vitest';
import { guessWsUrl } from '../src/core/config';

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
