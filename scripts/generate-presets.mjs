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
import { daisyExample, speechExample } from './presets/speech.mjs';
import { daisyJazzExample } from './presets/daisy-jazz.mjs';
import { examples } from './presets/examples.mjs';
import { electroExamples } from './presets/electro-examples.mjs';
import { promNightExample } from './presets/prom-night-example.mjs';
import { falseMemoryExample } from './presets/false-memory-example.mjs';
import './generate-feedback-delay.mjs';

const write = (file, data) => {
  const destination = new URL(`../${file}`, import.meta.url);
  fs.mkdirSync(new URL('.', destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(data, null, 2) + '\n');
};
write('web/src/presets/library.json', library);
write('examples/speech.json', speechExample());
write('examples/daisy-bell.json', daisyExample());
write('examples/daisy-bell-jazz.json', daisyJazzExample());
examples(write);
electroExamples(write);
promNightExample(write);
falseMemoryExample(write);
console.log(`Generated ${library.length + 1} factory presets, two electro packs, Prom Night ’86, False Memory, six showcases, feedback delay, speech, two Daisy Bell arrangements and three MIDI examples.`);
