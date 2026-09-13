// Deterministic, portable factory library. Run with Node from any directory.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const metadataKey = 'org.example.editor';
const library = [];
function preset(id, title, description, tags, instrument = false) {
  const nodes = [], connections = [];
  const add = (id, type, parameters = {}, data = {}, name = id) => {
    nodes.push({ id, type, parent: id === 'unit' ? '' : 'unit', name, parameters: Object.fromEntries(Object.entries(parameters).map(([k,v]) => [k, Array.isArray(v) ? v : [v]])), data, metadata: {} });
    return id;
  };
  const wire = (from, to, input = 'in', output = 'out') => connections.push({ id: `wire-${connections.length + 1}`, from, output, to, input });
  add('unit', instrument ? 'instrument' : 'group', {}, instrument ? { voices: 8 } : {}, title);
  const control = (port, value, min, max, to, input = port) => {
    const id = add(`control-${port}`, 'group.input', { default: value }, { port, kind: 'signal' }, port);
    nodes[0].metadata[metadataKey] ??= { sliders: {} };
    nodes[0].metadata[metadataKey].sliders[port] = { min, max, step: 'any' };
    if (to) wire(id, to, input);
    return id;
  };
  if (!instrument) add('input', 'group.input', {}, { port: 'in', kind: 'signal' }, 'Audio input');
  const finish = (last) => {
    add('output', 'group.output', {}, { port: instrument ? 'audio' : 'out', kind: 'signal' }, 'Audio output');
    wire(last, 'output');
    // Let the editor's dependency layout arrange internals; public controls have explicit ranges.
    const p = { format: 'sqrctl.preset', version: 1, id: `sqrctl.${id}`, revision: '1', title, description, tags,
      assets: [], requirements: { context: instrument ? 'outside-instrument' : 'any', nodeTypes: Object.fromEntries(nodes.map(n => [n.type, 1])) }, graph: { root: 'unit', nodes, connections } };
    library.push(p); return p;
  };
  return { add, wire, control, finish };
}
function synth(id, title, kind) {
  const percussion = ['kick','snare','hat'].includes(kind);
  const b = preset(id, title, percussion ? 'Velocity-sensitive percussion. Each MIDI note triggers a hit; Tune sets the body frequency.' : 'Velocity-sensitive polyphonic instrument. Connect MIDI and use the exposed tone, envelope and level controls.', [percussion ? 'percussion' : 'synth', 'instrument', kind], true);
  const { add, wire, control, finish } = b;
  add('note', 'note');
  const pluck = kind === 'pluck';
  let source;
  if (pluck) {
    source = add('string', 'resonator.string', { pluck: .35 });
    wire('note', source, 'frequency', 'pitch'); wire('note', source, 'gate', 'gate');
    control('decay', 3, .05, 12, source); control('brightness', .65, 0, 1, source);
    add('dc', 'dc.block'); wire(source, 'dc'); source = 'dc';
  } else {
    const noisy = kind === 'snare' || kind === 'hat';
    source = add('osc', noisy ? 'noise' : 'oscillator', { amplitude: noisy ? .5 : .18 }, noisy ? {} : { wave: ['bass','pad','lead'].includes(kind) ? 'saw' : 'sine' });
    if (!noisy) {
      if (kind === 'kick') {
        add('pitch-env', 'adsr', { attack: 0, decay: .035, sustain: 0, release: .01 }); wire('note', 'pitch-env', 'gate', 'gate');
        add('sweep', 'gain', { gain: 130 }); wire('pitch-env', 'sweep');
        add('pitch', 'add'); wire('sweep', 'pitch', 'a'); control('tune', 48, 25, 100, 'pitch', 'b'); wire('pitch', source, 'frequency');
      } else if (kind === 'pad') {
        add('detune', 'multiply', { b: [.997, 1.003] }); wire('note', 'detune', 'a', 'pitch'); wire('detune', source, 'frequency');
      } else {
        wire('note', source, 'frequency', 'pitch');
        if (kind === 'bell') {
          add('ratio', 'multiply', { b: 2.01 }); wire('note', 'ratio', 'a', 'pitch');
          add('fm', 'oscillator', { amplitude: 150 }); wire('ratio', 'fm', 'frequency'); wire('fm', source, 'frequency');
        }
      }
    }
    add('env', 'adsr', { attack: kind === 'pad' ? .5 : .001, decay: kind === 'kick' ? .35 : kind === 'hat' ? .06 : .25, sustain: percussion || kind === 'bell' ? 0 : .65, release: kind === 'pad' ? 1.5 : .15 });
    wire('note', 'env', 'gate', 'gate');
    control('attack', kind === 'pad' ? .5 : .001, 0, 3, 'env');
    control('decay', kind === 'kick' ? .35 : kind === 'hat' ? .06 : kind === 'bell' ? 2 : .25, .01, 5, 'env');
    control('release', kind === 'pad' ? 1.5 : kind === 'bell' ? 1.2 : .15, .01, 6, 'env');
    if (kind === 'snare') {
      add('body', 'oscillator', { amplitude: .22 }); control('tune', 180, 80, 350, 'body', 'frequency');
      add('sum', 'add'); wire(source, 'sum', 'a'); wire('body', 'sum', 'b'); source = 'sum';
    }
    add('filter', 'filter.svf', { q: kind === 'bass' ? 1.8 : .707 }, { mode: noisy ? 'highpass' : 'lowpass' }); wire(source, 'filter');
    control('cutoff', kind === 'bass' ? 850 : kind === 'hat' ? 6500 : kind === 'snare' ? 700 : kind === 'pad' ? 2200 : 6500, 20, 18000, 'filter');
    add('amp', 'gain'); wire('filter', 'amp'); wire('env', 'amp', 'gain'); source = 'amp';
  }
  add('velocity', 'gain'); wire(source, 'velocity'); wire('note', 'velocity', 'gain', 'velocity');
  add('level', 'gain'); wire('velocity', 'level'); control('level', pluck ? .7 : 1, 0, 2, 'level', 'gain');
  return finish('level');
}
synth('round-bass', 'Round bass', 'bass');
synth('wide-pad', 'Wide pad', 'pad');
synth('bright-lead', 'Bright lead', 'lead');
synth('glass-bell', 'Glass bell', 'bell');
synth('plucked-string', 'Plucked string', 'pluck');
synth('deep-kick', 'Deep kick', 'kick');
synth('noise-snare', 'Noise snare', 'snare');
synth('crisp-hat', 'Crisp hi-hat', 'hat');
for (const [id,title,time,feedback,mix,rate,depth] of [
  ['rubber-echo','Rubber echo',.35,.42,.3,0,0],
  ['stereo-echo','Stereo echo',[.28,.42],.4,.3,0,0],
  ['ensemble','Stereo ensemble',[.014,.019],.08,.45,.7,.003],
  ['flanger','Rubber flanger',.003,.6,.5,.2,.002],
]) {
  const { add, wire, control, finish } = preset(id,title,'Fractional delay with a 50 ms moving-head response: changing Time bends the pitch. Mix blends dry and wet; feedback is bounded. Times are in seconds.', ['effect','delay', ...(rate ? ['modulation'] : [])]);
  add('delay','delay'); wire('input','delay');
  control('time', time, .0001, 2, 'delay','seconds'); control('feedback',feedback,-.95,.95,'delay');
  if (rate) { add('lfo','lfo'); control('rate',rate,.01,5,'lfo','frequency'); control('depth',depth,0,.01,'lfo','depth'); wire('lfo','delay','seconds'); }
  add('mix','crossfade'); wire('input','mix','a'); wire('delay','mix','b'); control('mix',mix,0,1,'mix'); finish('mix');
}
for (const [id,title,decay,damping,mix] of [['small-room','Small room',.7,.65,.22],['soft-hall','Soft hall',3.8,.5,.28]]) {
  const { add,wire,control,finish } = preset(id,title,'Stereo four-line feedback-delay-network reverb. Decay is the nominal broadband RT60; damping shortens the high-frequency tail.', ['effect','reverb','stereo']);
  add('reverb','reverb'); wire('input','reverb'); control('decay',decay,.1,15,'reverb'); control('damping',damping,0,.98,'reverb'); control('mix',mix,0,1,'reverb'); finish('reverb');
}
for (const [id,title,type,drive] of [['warm-drive','Warm drive','saturator',9],['sine-fold','Sine fold','wavefolder',15]]) {
  const { add,wire,control,finish } = preset(id,title,'Antiderivative-antialiased waveshaping followed by DC removal. Drive and trim are in dB; bias changes symmetry. Dry/wet is aligned inside the shaper.', ['effect','distortion']);
  add('shape',type); wire('input','shape'); control('drive',drive,0,36,'shape'); control('bias',0,-2,2,'shape'); control('trim',-6,-24,12,'shape'); control('mix',1,0,1,'shape'); add('dc','dc.block'); wire('shape','dc'); finish('dc');
}
{
  const { add,wire,control,finish } = preset('bus-compressor','Bus compressor','Stereo-linked peak compressor following the audio input. Gain output includes makeup. Open the group to wire an external sidechain directly to the compressor.', ['effect','dynamics','mastering']);
  add('compressor','compressor'); wire('input','compressor');
  for (const [port,value,min,max] of [['threshold',-18,-60,0],['ratio',2,1,20],['attack',.02,0,.2],['release',.2,.01,2],['makeup',0,-12,24]]) control(port,value,min,max,'compressor');
  add('gain-out','group.output',{}, {port:'gain',kind:'signal'},'Gain control'); wire('compressor','gain-out','in','gain'); finish('compressor');
}
{
  const { add,wire,control,finish } = preset('output-limiter','Output limiter','Stereo-linked sample-peak limiter with 5 ms lookahead. Ceiling is dBFS. This is not a true-peak limiter; place it last in the output chain.', ['effect','dynamics','mastering']);
  add('limiter','limiter'); wire('input','limiter'); control('ceiling',-1,-24,0,'limiter'); control('release',.1,.005,1,'limiter'); finish('limiter');
}
{
  const { add,wire,control,finish } = preset('gentle-master','Gentle master','DC removal, gentle linked compression, subtle saturation and a -1 dBFS sample-peak ceiling. 5 ms limiter lookahead plus the shaper response; suitable as a starting point, with no loudness normalization.', ['effect','mastering','dynamics']);
  add('pre','db.toAmplitude'); control('inputGain',0,-24,24,'pre','in'); add('gain','gain'); wire('input','gain'); wire('pre','gain','gain');
  add('dc','dc.block',{cutoff:20}); wire('gain','dc'); add('comp','compressor',{ratio:1.6,attack:.025,release:.2,knee:9}); wire('dc','comp'); control('threshold',-15,-36,0,'comp');
  add('sat','saturator',{drive:1,trim:-1,mix:.1}); wire('comp','sat'); add('limit','limiter'); wire('sat','limit'); control('ceiling',-1,-12,0,'limit'); finish('limit');
}
fs.writeFileSync(path.join(root,'web/src/presets/library.json'), JSON.stringify(library,null,2)+'\n');
console.log(`Generated ${library.length} factory presets.`);
const operations = [];
const instances = new Map();
function insert(id) {
  const p = library.find(p => p.id === `sqrctl.${id}`);
  const name = local => `${id}.${local}`;
  for (const n of p.graph.nodes) operations.push({ op:'node.create', ...structuredClone(n), id:name(n.id), parent:n.parent ? name(n.parent) : 'root' });
  for (const e of p.graph.connections) operations.push({ op:'connect', ...e, id:name(e.id), from:name(e.from), to:name(e.to) });
  instances.set(id,name('unit')); return name('unit');
}
const connect = (from,to,input='in',output='out') => operations.push({op:'connect',id:`showcase-${operations.length}`,from,to,input,output});
const hall = insert('soft-hall'), master = insert('gentle-master'), echo = insert('rubber-echo');
operations.push({op:'parameter.set',nodeId:hall,portId:'mix',values:[.15]});
connect(echo,hall); connect(hall,master);
operations.push({op:'node.create',id:'speakers',type:'audio.output',name:'Output'}); connect(master,'speakers');
for (const [index,id] of ['round-bass','wide-pad','plucked-string','deep-kick','noise-snare','crisp-hat'].entries()) {
  const instrument = insert(id), notes = [];
  const note = (beat,duration,pitch,velocity=85) => notes.push({beat,duration,note:pitch,velocity});
  if (id === 'wide-pad') { for (const p of [48,55,60,64]) note(0,7,p,55); for (const p of [45,52,57,60]) note(8,7,p,55); }
  if (id === 'round-bass') for (let i=0;i<16;i++) note(i,.65,i<8 ? 36 : 33,95);
  if (id === 'plucked-string') for (let i=0;i<32;i++) note(i*.5,.22,[60,64,67,71,67,64,62,67][i%8]-(i>=16?3:0),70+(i%3)*8);
  if (id === 'deep-kick') for (let i=0;i<16;i++) note(i,.15,36,105);
  if (id === 'noise-snare') for (let i=1;i<16;i+=2) note(i,.18,38,80);
  if (id === 'crisp-hat') for (let i=0;i<32;i++) note(i*.5,.04,42,i%2?50:65);
  operations.push({op:'node.create',id:`sequence-${id}`,type:'sequencer',name:id,data:{notes,length:16,loop:false},metadata:{[metadataKey]:{position:[0,index*250]}}});
  operations.push({op:'node.metadata.set',id:instrument,key:metadataKey,value:{position:[500,index*700],...library.find(p=>p.id===`sqrctl.${id}`).graph.nodes[0].metadata[metadataKey]}});
  connect(`sequence-${id}`,instrument,'midi'); connect(instrument,id==='plucked-string'?echo:hall,'in','audio');
}
operations.push({op:'node.create',id:'tape-motion',type:'automation',name:'Rubber echo time',data:{length:16,loop:false,interpolation:'hold',points:[{beat:0,values:[.25]},{beat:7,values:[.42]},{beat:11,values:[.2]}]}});
connect('tape-motion',echo,'time');
fs.writeFileSync(path.join(root,'examples/factory-showcase.json'),JSON.stringify({operations},null,2)+'\n');
console.log(`Generated showcase (${operations.length} operations).`);
