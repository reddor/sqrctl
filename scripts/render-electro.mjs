// Render both eight-bar pack demos as metered 48 kHz stereo listening copies.
// Run node scripts/generate-presets.mjs first after changing the voices/patterns.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSong } from './songs/render-song.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const slug of ['miami-pressure', 'bboy-voltage']) {
  const patchPath = path.join(root, `examples/${slug}.json`);
  renderSong({ root, slug, patchPath, document: JSON.parse(fs.readFileSync(patchPath, 'utf8')) });
}
