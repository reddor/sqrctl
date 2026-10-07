import type { EngineDocument } from '../editor/types';
import { webUrl } from './config';

export async function createSourceExport(endpoint: string, document: EngineDocument, seconds: number, sampleRate: number, signal: AbortSignal): Promise<Blob> {
  const url = webUrl(endpoint);
  if (!url) throw new Error('The source export URL is invalid.');
  if (!Number.isFinite(seconds) || seconds < 0.1 || seconds > 600 || ![44100, 48000, 96000].includes(sampleRate))
    throw new Error('Choose a duration from 0.1 to 600 seconds and a supported sample rate.');
  const response = await fetch(url, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Accept: 'application/zip' },
    body: JSON.stringify({ v: 1, document, seconds, sampleRate }), signal,
  });
  if (!response.ok) {
    const fallback = response.status === 413 ? 'This project exceeds the service’s size limit.'
      : response.status === 429 ? 'Too many exports. Please try again later.'
      : response.status === 503 ? 'Source export is busy or unavailable. Please try again later.'
      : response.status === 504 ? 'Source export took too long. Try a shorter duration.'
      : `Source export failed (${response.status}).`;
    const result = await response.json().catch(() => null) as { error?: { message?: unknown } } | null;
    throw new Error(typeof result?.error?.message === 'string' ? result.error.message.slice(0, 2000) : fallback);
  }
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/zip')
    throw new Error('The source export service returned an invalid archive.');
  return response.blob();
}
