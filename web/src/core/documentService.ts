import type { EngineDocument } from '../editor/types';
import { webUrl } from './config';

export interface SavedDocument { id: string; url: string }

// Both services create an independent copy. Updating a cloud project, account
// management and resolving share URLs belong to the hosting application.
export async function createHostedDocument(endpoint: string, document: EngineDocument): Promise<SavedDocument> {
  const url = webUrl(endpoint);
  if (!url) throw new Error('The document service URL is invalid.');
  // Engine sample assets are out-of-band and have no portable export API yet.
  if (document.nodes.some(node => node.type === 'sample' || node.type === 'sequencer.wave'))
    throw new Error('Projects with sample nodes cannot be shared or saved to the cloud yet. Sample assets are not included in project files.');
  const response = await fetch(url, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ v: 1, document }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('Sign in on the hosting site, then try again.');
    if (response.status === 403) throw new Error('This account cannot save to that service.');
    if (response.status === 413) throw new Error('This project exceeds the service’s size limit.');
    throw new Error(`The document service could not save this copy (${response.status}).`);
  }
  const result = await response.json() as Partial<SavedDocument> | null;
  const link = webUrl(result?.url, url);
  if (!result || typeof result.id !== 'string' || !result.id || !link)
    throw new Error('The document service returned an invalid link.');
  return { id: result.id, url: link };
}
