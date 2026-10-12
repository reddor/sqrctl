import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHostedDocument } from '../src/core/documentService';
import { emptyDocument } from '../src/editor/documents';

afterEach(() => vi.unstubAllGlobals());
const setup = (status = 201, result: unknown = { id: 'abc', url: '/s/abc' }) => {
  vi.stubGlobal('location', new URL('https://studio.example/app/'));
  const fetch = vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => result });
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('hosted document copies', () => {
  it('sends the portable document and uses the service-provided link without guessing routes', async () => {
    const fetch = setup();
    const document = emptyDocument();
    expect(await createHostedDocument('/api/v1/snapshots', document)).toEqual({ id: 'abc', url: 'https://studio.example/s/abc' });
    expect(fetch).toHaveBeenCalledWith('https://studio.example/api/v1/snapshots', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', body: JSON.stringify({ v: 1, document }),
    }));
  });

  it.each([401, 403, 413, 500])('does not report HTTP %s as a saved copy', async status => {
    setup(status);
    await expect(createHostedDocument('/api/projects', emptyDocument())).rejects.toThrow();
  });

  it.each([null, {}, { id: 'x', url: 'javascript:alert(1)' }, { id: 'x', url: 'https://user:secret@example.com' }])('rejects invalid responses: %j', async result => {
    setup(201, result);
    await expect(createHostedDocument('/api/projects', emptyDocument())).rejects.toThrow('invalid link');
  });

  it('does not upload a project with unavailable sample assets', async () => {
    const fetch = setup(), document = emptyDocument();
    document.nodes.push({ ...document.nodes[1], id: 'sample', type: 'sample', data: { asset: 'local-asset' } });
    await expect(createHostedDocument('/api/projects', document)).rejects.toThrow('Sample assets');
    expect(fetch).not.toHaveBeenCalled();
  });
});
