// Extract the sound up to each mixer strip. The example documents remain the
// source of oscillator banks, envelopes, wiring and shared processing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { preset, key, range, hz, seconds, unit, level } from './builder.mjs';
import { collections } from './song-catalog.mjs';

// Expose a literal as a port without changing its authored channel defaults.
function expose(b, id, input, port, bounds, label) {
  const node = b.graph.nodes.find(n => n.id === id);
  const value = node?.parameters[input];
  assert(value, `Missing preset parameter ${id}.${input}`);
  delete node.parameters[input];
  b.control(port, value, bounds, id, input, label);
}

const modulation = {
  cutoff: [hz(), 'Cutoff · Hz'],
  drive: [range(0, 24), 'Drive · dB'],
  gain: [level, 'Amount'],
};

// Copy one layer, replacing any timeline modulation with its idle value.
// The caller reconnects the original output(s), including parallel wet paths.
function copyLayer(b, song, parent, sink, source, replacement) {
  const ids = new Set(), lanes = new Map();
  for (const n of song.nodes) {
    if (n.parent !== parent || n === source || n === sink || ['sequencer', 'group.output'].includes(n.type)) continue;
    if (n.type === 'automation') {
      lanes.set(n.id, n.data.idle);
      continue;
    }
    assert(!n.type.startsWith('mixer.'), `Unexpected mixer node ${n.id}`);
    ids.add(b.add(n.id, n.type, n.parameters, n.data, n.name));
  }
  const outputs = [];
  for (const { from, output, to, input } of song.connections) {
    if (!ids.has(to) && !(to === sink.id && input === 'in')) continue;
    if (lanes.has(from)) {
      assert(modulation[input], `Unknown modulation ${from} → ${to}.${input}`);
      const [bounds, label] = modulation[input];
      b.control(input, lanes.get(from), bounds, to, input, label);
      continue;
    }
    assert(ids.has(from) || from === source?.id, `External preset wire from ${from}`);
    const local = from === source?.id ? replacement : from;
    if (to === sink.id) outputs.push([local, output]);
    else b.wire(local, to, input, output);
  }
  assert(outputs.length, `No audio feeding ${sink.id}`);
  return (target, input = 'in') => {
    for (const [from, output] of outputs) b.wire(from, target, input, output);
  };
}

function instrument(song, source, info, [amount, envelope, color]) {
  const voice = preset(...info, source.data);
  const out = song.nodes.find(n => n.parent === source.id && n.type === 'group.output');
  const audio = copyLayer(voice, song, source.id, out);
  const env = source.id + '-' + envelope;
  const hit = voice.graph.nodes.find(n => n.id === env)?.type === 'envelope.percussive';
  if (color) {
    const [node, ...control] = color;
    expose(voice, source.id + '-' + node, ...control);
  }
  if (!hit) expose(voice, env, 'attack', 'attack', seconds(8), 'Attack · seconds');
  expose(voice, env, 'decay', 'decay', seconds(8), 'Decay · seconds');
  if (!hit) {
    expose(voice, env, 'sustain', 'sustain', unit, 'Sustain');
    expose(voice, env, 'release', 'release', seconds(8), 'Release · seconds');
  }

  const strip = song.nodes.find(n => n.parent === source.parent && n.type === 'mixer.channel');
  const feeds = song.connections.filter(e => e.to === strip.id && e.input === 'in');
  let b = voice, connect = audio;
  if (feeds.length !== 1 || feeds[0].from !== source.id) {
    // Effects after the voice sum must run only once, including on note release.
    audio(voice.output());
    b = preset(...info);
    const synth = b.embed(voice, 'synth-');
    b.wire(b.input('midi', 'midi', 'Keyboard'), synth, 'midi');
    for (const n of voice.graph.nodes.filter(n => n.type === 'group.input')) {
      const port = n.data.port;
      b.control(port, n.parameters.default, n.metadata[key].sliders.default, synth, port, n.name);
    }
    connect = copyLayer(b, song, source.parent, strip, source, synth);
    // Let the player shape the same tone and drive on unautomated parts.
    for (const n of b.graph.nodes.filter(n => n.parent === b.graph.root)) {
      if (n.type === 'filter.svf' && !n.data.mode && n.parameters.cutoff)
        expose(b, n.id, 'cutoff', 'cutoff', ...modulation.cutoff);
      if (n.type === 'saturator' && n.parameters.drive)
        expose(b, n.id, 'drive', 'drive', ...modulation.drive);
    }
  }
  connect(b.add('output-level', 'gain', {}, {}, 'Output level'));
  b.control('level', amount, level, 'output-level', 'gain', 'Output level');
  return b.finish('output-level', 'audio');
}

function effect(song, source, info) {
  const b = preset(...info);
  const input = b.input();
  const strip = song.nodes.find(n => n.parent === source.parent && n.type === 'mixer.channel');
  const wet = copyLayer(b, song, source.parent, strip, source, input);
  for (const n of b.graph.nodes.slice()) {
    if (n.type === 'filter.svf') {
      const high = n.data.mode === 'highpass';
      expose(b, n.id, 'cutoff', high ? 'lowCut' : 'highCut', hz(), high ? 'Low cut · Hz' : 'High cut · Hz');
    } else if (n.type === 'reverb') {
      expose(b, n.id, 'decay', 'decay', range(.1, 15, 'logarithmic'), 'Decay · seconds');
      expose(b, n.id, 'damping', 'damping', range(0, .98), 'Damping');
    } else if (n.type === 'delay' && n.parameters.seconds) {
      expose(b, n.id, 'seconds', 'time', range(.001, 2, 'logarithmic'), 'Stereo time · seconds');
      expose(b, n.id, 'feedback', 'feedback', range(0, .85), 'Feedback');
    }
  }
  b.add('blend', 'crossfade');
  b.wire(input, 'blend', 'a');
  wet('blend', 'b');
  b.control('mix', 1, unit, 'blend', 'mix', 'Dry / wet');
  return b.finish('blend');
}

for (const [slug, catalog] of Object.entries(collections)) {
  const song = JSON.parse(fs.readFileSync(new URL(`../../examples/${slug}.json`, import.meta.url)));
  const sources = song.nodes.filter(n => n.type === 'instrument' || n.type === 'mixer.sendto');
  assert.deepEqual(sources.map(n => n.parent).sort(), Object.keys(catalog).sort(), slug);
  for (const source of sources) {
    const [tags, description, ...settings] = catalog[source.parent];
    const isVoice = source.type === 'instrument';
    const info = [`${slug}-${source.parent}`, source.name, `${description} From ${song.data.title}.`,
      [isVoice ? 'instrument' : 'effect', slug, ...tags.split(' ')]];
    const p = isVoice ? instrument(song, source, info, settings) : effect(song, source, info);
    p.revision = '1';
  }
}
