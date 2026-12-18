import { inspectWav } from './wavIndex';

self.onmessage = async ({ data }: MessageEvent<{ file: File; path: string }>) => {
  try { self.postMessage(await inspectWav(data.file, data.path)); }
  catch { self.postMessage(null); }
};
