// Deterministic factory library and playable examples. Run from any directory.
import fs from 'node:fs';
import { library } from './presets/builder.mjs';
import './presets/instruments.mjs';
import './presets/effects.mjs';
import './presets/electric-piano.mjs';
import './presets/generators.mjs';
import './presets/wavetables.mjs';
import './presets/percussion-strings.mjs';
import './presets/midi.mjs';
import './presets/electro.mjs';
import './presets/drum-machines.mjs';
import './presets/song-presets.mjs';
import { examples } from './presets/examples.mjs';
import { electroExamples } from './presets/electro-examples.mjs';
import './generate-feedback-delay.mjs';

const write = (file, data) => {
  const destination = new URL(`../${file}`, import.meta.url);
  fs.mkdirSync(new URL('.', destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(data, null, 2) + '\n');
};
write('web/src/presets/library.json', library);
examples(write);
electroExamples(write);
console.log(`Generated ${library.length + 1} factory presets, two electro packs, six showcases, feedback delay and three MIDI examples.`);
