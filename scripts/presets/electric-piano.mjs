// A synthesized tine piano and a shared suitcase/studio chain. No sample assets.
import { preset, range, hz, unit, key } from './builder.mjs';

const b = preset('amber-tines', 'Amber tines',
  '24-voice Rhodes-inspired electric piano: velocity-dependent FM tone bars, a separately decaying inharmonic tine, hammer noise and quiet damper release. Soft notes are round; hard notes bark. Decay/release are seconds; bark and bell are amounts. CC64 sustain and pitch bend use the instrument engine. Pair with Suitcase studio, or insert Amber suitcase for the complete sound.',
  ['instrument', 'keys', 'electric-piano', 'fm'], { voices: 24, pitchBendRange: 2 });
b.add('note', 'note');
const env = (id, attack, decay, release, inverted = false) => {
  b.add(id, 'adsr', { attack, decay, sustain: 0, release });
  b.wire(inverted ? 'key-up' : 'note', id, 'gate', inverted ? 'out' : 'gate');
};
const pitch = (id, ratio, amplitude) => {
  b.add(`${id}-pitch`, 'gain', { gain: ratio }); b.wire('note', `${id}-pitch`, 'in', 'pitch');
  b.add(id, 'oscillator', { amplitude }, { wave: 'sine' }); b.wire(`${id}-pitch`, id, 'frequency');
};
// A continuous velocity curve changes both level and timbre, without layer switches.
b.add('velocity-squared', 'multiply'); b.wire('note', 'velocity-squared', 'a', 'velocity'); b.wire('note', 'velocity-squared', 'b', 'velocity');
b.add('touch-linear', 'gain', { gain: .6 }); b.wire('note', 'touch-linear', 'in', 'velocity');
b.add('touch-hard', 'gain', { gain: .4 }); b.wire('velocity-squared', 'touch-hard');
b.add('touch', 'add'); b.wire('touch-linear', 'touch', 'a'); b.wire('touch-hard', 'touch', 'b');
env('body-env', .003, 5.2, .19); b.control('decay', 5.2, range(.6, 12, 'logarithmic'), 'body-env', 'decay', 'Tone-bar decay · seconds');
b.control('release', .19, range(.035, 1.5, 'logarithmic'), 'body-env', 'release', 'Damper release · seconds');
b.add('body-curve', 'multiply'); b.wire('body-env', 'body-curve', 'a'); b.wire('body-env', 'body-curve', 'b');
env('bark-env', .001, .72, .1);
b.add('bark-touch', 'multiply'); b.wire('bark-env', 'bark-touch', 'a'); b.wire('velocity-squared', 'bark-touch', 'b');
b.add('bark-depth', 'gain'); b.wire('bark-touch', 'bark-depth'); b.control('bark', 1.55, range(0, 3.5, 'power'), 'bark-depth', 'gain', 'Bark · touch-sensitive FM');
b.add('warmth', 'add', { b: .12 }); b.wire('bark-depth', 'warmth', 'a');
b.add('fm-hz', 'multiply'); b.wire('warmth', 'fm-hz', 'a'); b.wire('note', 'fm-hz', 'b', 'pitch');
pitch('tone-mod', 1, 1); b.wire('fm-hz', 'tone-mod', 'amplitude');
pitch('tone-bar', 1, .14); b.wire('tone-mod', 'tone-bar', 'frequency');
pitch('fundamental', 1, .035);
b.add('body-amp', 'gain'); b.wire('tone-bar', 'body-amp'); b.wire('fundamental', 'body-amp'); b.wire('body-curve', 'body-amp', 'gain');
// A slightly stretched seventh partial provides the metallic tine; its shorter
// envelope and velocity squared keep it out of the soft, warm sustain.
pitch('tine', 7.013, .032); env('tine-env', .001, 1.2, .12);
b.add('tine-curve', 'multiply'); b.wire('tine-env', 'tine-curve', 'a'); b.wire('tine-env', 'tine-curve', 'b');
b.add('tine-touch', 'multiply'); b.wire('tine-curve', 'tine-touch', 'a'); b.wire('velocity-squared', 'tine-touch', 'b');
b.add('tine-amp', 'gain'); b.wire('tine', 'tine-amp'); b.wire('tine-touch', 'tine-amp', 'gain');
b.add('bell-level', 'gain'); b.wire('tine-amp', 'bell-level'); b.control('bell', .8, range(0, 2, 'power'), 'bell-level', 'gain', 'Tine bell');
// Hammer and key-release transients are intentionally much quieter than the tone.
b.add('mechanical-noise', 'noise', { amplitude: .035 });
b.add('felt', 'filter.svf', { cutoff: 1100, q: .65 }, { mode: 'bandpass' }); b.wire('mechanical-noise', 'felt');
env('hammer-env', .001, .022, .01);
b.add('key-invert', 'gain', { gain: -1 }); b.wire('note', 'key-invert', 'in', 'gate');
b.add('key-up', 'add', { b: 1 }); b.wire('key-invert', 'key-up', 'a'); env('damper-env', .002, .038, .01, true);
b.add('damper-level', 'gain', { gain: .22 }); b.wire('damper-env', 'damper-level');
b.add('mechanics-amp', 'gain'); b.wire('felt', 'mechanics-amp'); b.wire('hammer-env', 'mechanics-amp', 'gain'); b.wire('damper-level', 'mechanics-amp', 'gain');
b.add('mechanics-level', 'gain'); b.wire('mechanics-amp', 'mechanics-level'); b.control('mechanics', .35, unit, 'mechanics-level', 'gain', 'Hammer / damper');
b.add('pickup', 'filter.svf', { q: .62 }, { mode: 'lowpass' });
for (const layer of ['body-amp', 'bell-level', 'mechanics-level']) b.wire(layer, 'pickup');
b.control('tone', 6200, hz(1200, 14000), 'pickup', 'cutoff', 'Pickup tone · Hz');
b.add('velocity-amp', 'gain'); b.wire('pickup', 'velocity-amp'); b.wire('touch', 'velocity-amp', 'gain');
b.add('output-level', 'gain'); b.wire('velocity-amp', 'output-level'); b.control('level', .85, range(0, 1.5, 'power'), 'output-level', 'gain', 'Output level');
export const amberTines = b.finish('output-level');

const f = preset('suitcase-studio', 'Suitcase studio',
  'Shared stereo electric-piano processing: rumble removal, asymmetric preamp saturation, cabinet tone, gentle compression, opposite-phase suitcase tremolo, slow stereo chorus and a damped room. Insert after an instrument so the effects continue through note releases. Drive is dB, tone Hz, tremolo rate Hz, room time seconds; other controls are amounts.',
  ['effect', 'electric-piano', 'modulation', 'stereo']);
f.input();
f.add('rumble', 'filter.svf', { cutoff: 48, q: .6 }, { mode: 'highpass' }); f.wire('input-in', 'rumble');
f.add('preamp', 'saturator', { bias: .045, mix: .8 }); f.wire('rumble', 'preamp');
f.control('drive', 6, range(0, 18, 'linear', .1), 'preamp', 'drive', 'Preamp drive · dB');
// Compensate the small-signal gain as drive rises; compression catches chord peaks.
f.add('drive-trim', 'gain', { gain: -.7 }); f.wire('control-drive', 'drive-trim'); f.wire('drive-trim', 'preamp', 'trim');
f.add('dc', 'dc.block', { cutoff: 18 }); f.wire('preamp', 'dc');
f.add('cabinet', 'filter.svf', { q: .58 }, { mode: 'lowpass' }); f.wire('dc', 'cabinet');
f.control('tone', 5200, hz(900, 12000), 'cabinet', 'cutoff', 'Cabinet tone · Hz');
f.add('glue', 'compressor', { threshold: -20, ratio: 1.7, knee: 9, attack: .024, release: .18, makeup: 1.5 }); f.wire('cabinet', 'glue');
f.add('trem-lfo', 'lfo', { depth: [.5, -.5], offset: [.5, .5] }, { wave: 'sine' });
f.control('rate', 4.4, hz(.2, 10), 'trem-lfo', 'frequency', 'Tremolo rate · Hz');
f.add('trem-amp', 'gain'); f.wire('glue', 'trem-amp'); f.wire('trem-lfo', 'trem-amp', 'gain');
f.add('trem-mix', 'crossfade'); f.wire('glue', 'trem-mix', 'a'); f.wire('trem-amp', 'trem-mix', 'b');
f.control('tremolo', .32, unit, 'trem-mix', 'mix', 'Suitcase stereo tremolo');
f.add('chorus-lfo', 'lfo', { frequency: [.27, .331], depth: [.0012, .0016], offset: [.014, .019] });
f.add('chorus-delay', 'delay', { feedback: .045 }); f.wire('trem-mix', 'chorus-delay'); f.wire('chorus-lfo', 'chorus-delay', 'seconds');
f.add('chorus-mix', 'crossfade'); f.wire('trem-mix', 'chorus-mix', 'a'); f.wire('chorus-delay', 'chorus-mix', 'b');
f.control('chorus', .2, range(0, .5), 'chorus-mix', 'mix', 'Stereo chorus');
// Filter only the wet room input so bass notes remain solid and centered.
f.add('room-hp', 'filter.svf', { cutoff: 260, q: .7 }, { mode: 'highpass' }); f.wire('chorus-mix', 'room-hp');
f.add('room', 'reverb', { damping: .68, mix: 1 }); f.wire('room-hp', 'room');
f.control('roomTime', 1.4, range(.25, 5, 'logarithmic'), 'room', 'decay', 'Room decay · seconds');
f.add('room-mix', 'crossfade'); f.wire('chorus-mix', 'room-mix', 'a'); f.wire('room', 'room-mix', 'b');
f.control('room', .17, range(0, .6), 'room-mix', 'mix', 'Room amount');
f.add('output-level', 'gain'); f.wire('room-mix', 'output-level');
f.control('level', 1, range(0, 2, 'power'), 'output-level', 'gain', 'Output level');
export const suitcaseStudio = f.finish('output-level');

const s = preset('amber-suitcase', 'Amber suitcase',
  'The complete ready-to-play Amber electric piano: 24-voice touch-sensitive tine synthesis into a shared Suitcase studio rack. MIDI in, stereo audio out. Soft chords bloom warmly; strong notes add bark and bell. Includes preamp, cabinet, compression, stereo tremolo, chorus and room. Open the group to customize the dry piano and processing separately.',
  ['instrument', 'keys', 'electric-piano', 'stereo']);
const piano = s.embed(amberTines, 'piano-'), rack = s.embed(suitcaseStudio, 'fx-');
s.wire(s.input('midi', 'midi', 'Keyboard / sustain'), piano, 'midi'); s.wire(piano, rack, 'in', 'audio');
for (const [p, target, ports] of [[amberTines, piano, ['bark', 'bell', 'decay', 'release', 'mechanics']],
  [suitcaseStudio, rack, ['drive', 'tone', 'rate', 'tremolo', 'chorus', 'roomTime', 'room', 'level']]]) {
  for (const port of ports) {
    const c = p.graph.nodes.find(n => n.parent === p.graph.root && n.type === 'group.input' && n.data.port === port);
    s.control(port, c.parameters.default, p.graph.nodes[0].metadata[key].sliders[port], target, port, c.name);
  }
}
export const amberSuitcase = s.finish(rack, 'audio');
