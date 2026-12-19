// node scripts/generate-small-change.mjs [--render]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createSongGraph } from './songs/song-graph.mjs';
import { renderSong } from './songs/render-song.mjs';
import { score, bpm, scenes, beats, sceneLength, tailBeats } from './songs/small-change-score.mjs';
import { instruments } from './songs/small-change-voices.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const title = 'Small Change', slug = 'small-change', length = beats + tailBeats, seconds = 60/bpm;
const { node, nodes, connections, group, number, strip, output, instrument, addTo, curve } =
  createSongGraph('sc', length, ['vault', 'orbit', 'table']);
node('', 'root', 'group', title);
const hp = { mode:'highpass' };
const bars = points => points.map(([t,v]) => [t/4,v]);
const move = (parent, id, name, points, idle=points[0][1]) => curve(parent, id, name, bars(points), idle);
let index = 0;
const { banks, moves } = score();
const ids = [];
// On load, SQRCTL assigns incarnations in ID order, starting at nextId. Those
// numbers seed noise and exciters. Sort the new groups after the sketch's ten
// instruments so its original coin and drum attacks remain reproducible.
instruments((key, name, voices, gain, pan, amounts, build, target='mixer-sum') => {
  const id = ['pot','wire','brass','bow','skip'].includes(key) ? 'x-'+key : key;
  ids.push(key);
  const track = number(++index)+' · '+name;
  const bank = banks[key];
  group(id, track, (index-1)%4, Math.floor((index-1)/4)*1.6);
  const { audio } = instrument({id,name,voices,build},track,bank);
  const balance = Array.isArray(pan) ? move(id,'pan',name+' · pan',pan,0) : pan;
  const channel = strip(id,index,name,audio,target,gain,balance,amounts);
  if (id==='kick') output(id,channel);
}, moves);
assert.deepEqual(ids.sort(), Object.keys(banks).sort());

for(const [id,name,x,low,high,level] of [
  ['table','Table top',3,259,9400,1.07],['orbit','Skipping echoes',0,441,5700,.88],['vault','The vault',1,226,6500,1.08]
]){
  group(id,number(++index)+' · '+name,x,id==='table'?4.8:6.4);
  const fx=addTo(id);
  const send=fx('send','mixer.sendto',{}, {},name);
  const filter=fx('floor','filter.svf',{in:send,cutoff:low},hp);
  const echo=fx('echo','delay',{in:filter,seconds:id==='orbit'?[seconds*.75,seconds*1.25]:id==='table'?[.006,.012]:[.029,.044],
    feedback:id==='orbit'?[.47,.38]:id==='table'?.21:0});
  const wet=id==='orbit'?echo:fx('room','reverb',{in:echo,decay:id==='table'?.49:7.8,damping:id==='table'?.33:.44,mix:1});
  const tone=fx('distance','filter.svf',{in:wet,cutoff:high});
  let audio=tone;
  if(id==='vault'){
    const level=move(id,'depth','Size of the room',[[0,0],[.65,.03],[1.68,.37],[3.62,1.35],[4.36,.74],[12,1],
      [18,.83],[30,.88],[32,1.18],[39,1.33],[46,1.08],[48,.71],[55,.93],[60,1.08],[61.8,0],
      [64,0],[68,.39],[74,.96],[84,.63],[94,1.1],[96,.76],[109,.84],[124,1.04],[128,.58],
      [143,.74],[152,1.04],[160,1.31],[173,1.46],[186,1.2],[192,1.08],[208,.92],[222,1.29],
      [226,.71],[238,1.16],[248,.93],[252,0],[256,0],[257,.66],[272,.8],[288,.64],[298,.55],
      [311,.85],[319,1.08],[320,1.4],[332,1.55],[343,1.11],[348,0],[352,0],[353,.91],[368,.89],
      [380,1.11],[384,.81],[396,1.07],[400,1.35],[405,1.2],[409.5,.75],[411.68,0]],.95);
    audio=fx('height','gain',{in:tone,gain:level});
  }
  strip(id,index,name,audio,id==='table'?'mixer-sum':'air-strip',level,0,id==='orbit'?{vault:.46}:{});
}
for(const [id,name,x,thr,rel] of [['bass','Undertow',2,-22,.075],['air','Reflections',3,-17,.16]]){
  group(id,number(++index)+' · '+name,x,6.4,{key:'kick:audio'});
  const fx=addTo(id),input=strip(id,index,name,null,'',1);
  const sidechain=fx('key','group.input',{},{port:'key',kind:'signal'});
  const dry=fx('space','compressor',{in:input,sidechain,threshold:thr,ratio:4,knee:4,attack:.0016,release:rel});
  const level=move(id,'level',name+' · cut',[
    [0,1],[46.2,1],[46.28,0],[47.98,0],[48,1],[61.76,1],[61.9,0],[64,0],[64.025,1],
    [127.54,1],[127.64,0],[127.97,0],[128,1],[159.24,1],[159.41,0],[159.97,0],[160,1],
    [252.19,1],[252.29,0],[255.96,0],[256,1],[319.57,1],[319.74,0],[319.97,0],[320,1],
    [348.14,1],[348.28,0],[351.97,0],[352,1],[409.5,1],[411.65,0],
  ],1);
  output(id,fx('level-out','gain',{in:dry,gain:level}));
}
const sum=node('root','mixer-sum','mixer.sum','Mix',{in:['bass:audio','air:audio']},{},{position:[0,1150]});
// Capture the last eighth or sixteenth of a beat and replay it up to three
// times. Read from the original mix on every pass so the edits cannot feed back.
const cuts=group('x-cuts','Skip and catch',1,8.2,{mix:sum});
const edit=addTo(cuts);
const original=edit('source','group.input',{},{port:'mix',kind:'signal'});
let edited=original;
// [start of the source fragment, length in eighths of a beat, number of copies]
const repeats=[
  [87.75,1,1],[111.5,1,3],[126,2,2],[130,2,2],[135.5,1,3],[139.75,1,1],
  [142,2,3],[146,1,3],[150,2,3],[154,2,2],[219.75,1,1],[231.5,1,2],
  [245.75,1,1],[251,1,3],[263.75,1,1],[270,2,2],[277.5,1,3],[287.5,1,2],
  [295,1,2],[303.5,1,3],[313,2,2],[317,1,3],[361.75,1,1],[375.5,1,3],[382,2,2],[394,1,2],
];
for(const step of [1,2,3,4,6]){
  const points=[[0,0]];
  for(const [at,size,count] of repeats) {
    if(step%size || step>size*count) continue;
    const start=at+step/8, end=start+size/8;
    const release=step<size*count ? end+.014 : end;
    points.push([start-.006,0],[start+.006,1],[release-.006,1],[release+.006,0]);
  }
  const delay=edit('copy-'+step,'delay',{in:original,seconds:step*seconds/8,feedback:0});
  const mix=move(cuts,'take-'+step,'Skip · '+step+'/32',points);
  edited=edit('edit-'+step,'crossfade',{a:edited,b:delay,mix});
}
const brake=move(cuts,'brake','Flywheel · drag',[
  [0,.003],[157.98,.003],[158.63,.127],[159.4,.414],[160,.003],
  [318,.003],[318.73,.124],[319.72,.513],[320.4,.003],
]);
const tape=edit('wheel','delay',{in:edited,seconds:brake,feedback:0});
const slow=edit('highpass','filter.svf',{in:tape,cutoff:37},hp);
const stop=move(cuts,'stop','Flywheel · catch',[
  [0,0],[157.93,0],[157.98,1],[159.5,1],[159.67,0],
  [317.93,0],[318,1],[319.77,1],[319.89,0],
]);
output(cuts, edit('catch','crossfade',{a:edited,b:slow,mix:stop}));
group('print','Dynamics',2,8.2,{mix:cuts+':audio'});
const fx=addTo('print');
const input=fx('mix','group.input',{},{port:'mix',kind:'signal'});
const clean=fx('rumble','dc.block',{in:input,cutoff:15});
const shape=move('print','shape','Cuts',[[0,1.24],[3.44,1.21],[3.7,0],[3.975,0],[4,1],[31.81,1],[31.89,.12],[32,.87],
  [36,.83],[40,.77],[44,.89],[46.21,.97],[46.29,0],[47.47,0],[47.49,1.03],[47.98,1],[61.8,1],[61.91,0],[62.17,0],[62.2,1.13],[64,1],
  [74,1.05],[88,.99],[95.82,.94],[95.89,0],[95.98,0],[96,1],[112,.97],[127.54,.99],[127.64,0],[127.98,0],[128,1],
  [144,.98],[154,.96],[158.5,.83],[159.48,0],[159.97,0],[160,.63],[168,.74],[176,.64],[190,.73],[200,.82],[216,.93],
  [228,.97],[244,1],[252.17,.98],[252.27,0],[252.72,0],[252.78,1.12],[255.5,1],[255.69,0],[255.975,0],[256,1.02],
  [272,1],[288,1],[305,1.03],[318,.99],[319.53,.81],[319.75,0],[319.97,0],[320,.67],[328,.69],[336,.78],[348,.96],
  [348.26,0],[348.74,0],[348.78,1.26],[351.76,1.12],[351.83,0],[351.98,0],[352,1.01],
  [368,1],[383.61,1],[383.74,0],[383.98,0],[384,.98],[396,1],[399.92,.88],[404,.93],[410.82,.76],[411.67,0],
  [411.97,0],[412,1.12],[415.98,.96],[420,.63],[423.42,0]],1);
const bus=fx('trim','gain',{in:clean,gain:shape});
const comp=fx('glue','compressor',{in:bus,threshold:-11,ratio:1.75,attack:.022,release:.112,knee:5,makeup:1.45});
const color=fx('colour','saturator',{in:comp,drive:3.1,trim:-.27,mix:.22});
output('print',fx('ceiling','limiter',{in:color,ceiling:-1.6,release:.076},{lookaheadMs:5}));
node('root','master','master',title+' · '+bpm,{audio:'print:audio',bpm},{},{position:[1170,1150]});
const sketchNextId = 511;
assert(nodes.length < sketchNextId);
const document={format:1,revision:'0',nextId:String(sketchNextId),data:{
  title,bpm,beats,tailBeats,durationSeconds:length*seconds,timeSignature:'4/4',key:'F# minor',
  description:'A coin wobbles, falls through the floor and lands back on the table. All sounds synthesized in SQRCTL.',
  sections:scenes.map((name,i)=>({name,beat:i*sceneLength,length:sceneLength})),
},nodes,connections};
assert.equal(new Set(nodes.map(n=>n.id)).size,nodes.length);
assert(nodes.length <= 512 && connections.length <= 2048);
assert(Buffer.byteLength(JSON.stringify(document)) < 1024*1024-1024);
const patchPath=path.join(root,'examples',slug+'.json');
fs.writeFileSync(patchPath,JSON.stringify(document,null,2)+'\n');
console.log(nodes.length,'nodes,',connections.length,'connections');
if (process.argv.includes('--render')) renderSong({root,slug:slug+'-full',patchPath,document});
