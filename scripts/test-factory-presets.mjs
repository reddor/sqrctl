// Render every factory graph through the native CLI, including voices and tails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.env.SQRCTL_NATIVE || path.join(root,'build/midi/sqrctl.exe');
const presets = JSON.parse(fs.readFileSync(path.join(root,'web/src/presets/library.json')));
const destination = path.join(root,'build/preset-renders'); fs.mkdirSync(destination,{recursive:true});
const summary = [];
for (const p of presets) {
  const instrument = p.graph.nodes[0].type === 'instrument';
  const ops = p.graph.nodes.map(n=>({op:'node.create',...n,parent:n.parent || 'root'}));
  ops.push(...p.graph.connections.map(e=>({op:'connect',...e})));
  ops.push({op:'node.create',id:'test-source',type:instrument?'sequencer':'oscillator',parameters:instrument?{}:{frequency:[220,330],amplitude:[.3,.15]},data:instrument?{length:4,loop:false,notes:[{beat:0,duration:.15,note:60,velocity:100},{beat:1,duration:.2,note:67,velocity:85},{beat:2,duration:.3,note:64,velocity:90}]}:{}});
  ops.push({op:'connect',id:'test-in',from:'test-source',output:'out',to:p.graph.root,input:instrument?'midi':'in'});
  ops.push({op:'node.create',id:'test-output',type:'audio.output'});
  ops.push({op:'connect',id:'test-out',from:p.graph.root,output:instrument?'audio':'out',to:'test-output',input:'in'});
  const slug = p.id.replace('sqrctl.',''), patch = path.join(destination,`${slug}.json`), wav = path.join(destination,`${slug}.wav`);
  fs.writeFileSync(patch,JSON.stringify({operations:ops}));
  const result = spawnSync(executable,['--patch',patch,'--render',wav,'--seconds','3'],{encoding:'utf8',windowsHide:true});
  if (result.status !== 0) throw new Error(`${p.title}: ${result.stderr}`);
  const bytes = fs.readFileSync(wav); let peak=0,sum=0;
  for(let i=44;i<bytes.length;i+=4) {const x=bytes.readFloatLE(i); if(!Number.isFinite(x))throw new Error(`${p.title}: nonfinite audio`); peak=Math.max(peak,Math.abs(x));sum+=x*x;}
  const rms=Math.sqrt(sum/((bytes.length-44)/4));
  if(peak<1e-5 || peak>4 || rms<1e-6)throw new Error(`${p.title}: unexpected levels ${peak}/${rms}`);
  summary.push({title:p.title,peak,rms});
}
fs.writeFileSync(path.join(destination,'levels.json'),JSON.stringify(summary,null,2)+'\n');
console.log(`Rendered ${summary.length} factory presets: all finite, audible and bounded. WAV previews: ${destination}`);
