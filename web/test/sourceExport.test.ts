import { afterEach, expect, it, vi } from 'vitest';
import { createSourceExport } from '../src/core/sourceExport';
import { emptyDocument } from '../src/editor/documents';

afterEach(() => vi.unstubAllGlobals());
const signal = new AbortController().signal;
it('sends one descriptor per referenced sound and refuses missing metadata before uploading', async () => {
  vi.stubGlobal('location', new URL('https://studio.example/'));
  const fetch = vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ 'Content-Type': 'application/zip' }), blob: async () => new Blob() });
  vi.stubGlobal('fetch', fetch);
  const document = emptyDocument();
  const id = 'sha256:' + 'c'.repeat(64), other = 'sha256:' + 'a'.repeat(64);
  const sound = { id, file: new File(['secret PCM'], 'private/Kick.wav'), cached: true, rate: 24000, frames: 123, channels: 2, bytes: 984 };
  document.nodes.push({ ...document.nodes[1], id: 'hit', type: 'sample', data: { asset: id } },
    { ...document.nodes[1], id: 'lane', type: 'sequencer.wave', data: { patterns: [{ asset: id }] } });
  await expect(createSourceExport('/export', document, 1, 48000, signal)).rejects.toThrow('Missing metadata');
  expect(fetch).not.toHaveBeenCalled();
  await createSourceExport('/export', document, 1, 48000, signal, new Map([[id, sound], [other, { ...sound, id: other }]]));
  const payload = JSON.parse(fetch.mock.calls[0][1].body);
  expect(payload.samples).toEqual([{ id, name: 'Kick.wav', sampleRate: 24000, frames: 123, channels: 2 }]);
});
it('uploads the current project and options and returns a ZIP', async () => {
  vi.stubGlobal('location', new URL('https://studio.example/app/'));
  const blob = new Blob(['zip']);
  const fetch = vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ 'Content-Type': 'application/zip' }), blob: async () => blob });
  vi.stubGlobal('fetch', fetch);
  const document = emptyDocument();
  expect(await createSourceExport('/api/v1/source-export', document, 24, 44100, signal)).toBe(blob);
  expect(fetch).toHaveBeenCalledWith('https://studio.example/api/v1/source-export', expect.objectContaining({
    method: 'POST', redirect: 'error', cache: 'no-store', signal,
    body: JSON.stringify({ v: 1, document, seconds: 24, sampleRate: 44100 }),
  }));
});
it('reports native diagnostics and proxy errors without downloading error pages', async () => {
  vi.stubGlobal('location', new URL('https://studio.example/'));
  const fetch = vi.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: { message: 'Live input is unsupported' } }) });
  vi.stubGlobal('fetch', fetch);
  await expect(createSourceExport('/export', emptyDocument(), 32, 48000, signal)).rejects.toThrow('Live input');
  fetch.mockResolvedValue({ ok: false, status: 429, json: async () => { throw new Error('HTML'); } });
  await expect(createSourceExport('/export', emptyDocument(), 32, 48000, signal)).rejects.toThrow('Too many exports');
  fetch.mockResolvedValue({ ok: true, headers: new Headers({ 'Content-Type': 'text/html' }) });
  await expect(createSourceExport('/export', emptyDocument(), 32, 48000, signal)).rejects.toThrow('invalid archive');
});
it('rejects unsafe endpoints and invalid duration before uploading', async () => {
  vi.stubGlobal('location', new URL('https://studio.example/'));
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  await expect(createSourceExport('javascript:alert(1)', emptyDocument(), 32, 48000, signal)).rejects.toThrow('URL');
  await expect(createSourceExport('/export', emptyDocument(), 0, 48000, signal)).rejects.toThrow('duration');
  expect(fetch).not.toHaveBeenCalled();
});
