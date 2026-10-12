// Native float render, deterministic PCM16 listening copy and section-level QA.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

export function renderSong({ root, slug, patchPath, document }) {
  const out = path.join(root, 'out'); fs.mkdirSync(out, { recursive: true });
  const native = process.env.SQRCTL_NATIVE || path.join(root, 'build/native', process.platform === 'win32' ? 'sqrctl.exe' : 'sqrctl');
  const floatPath = path.join(out, `${slug}-float.wav`), seconds = document.data.durationSeconds;
  const result = spawnSync(native, ['--patch', patchPath, '--render', floatPath, '--seconds', String(seconds)], { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr);
  const bytes = fs.readFileSync(floatPath);
  let data, rate, channels;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4);
    if (type === 'fmt ') { assert.equal(bytes.readUInt16LE(offset + 8), 3); channels = bytes.readUInt16LE(offset + 10); rate = bytes.readUInt32LE(offset + 12); assert.equal(bytes.readUInt16LE(offset + 22), 32); }
    if (type === 'data') data = bytes.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + size % 2;
  }
  assert(data && rate === 48000 && channels === 2, 'Expected 48 kHz stereo float WAV');
  const samples = data.length / 4, frames = samples / 2;
  assert(Math.abs(frames / rate - seconds) < .001, 'Render duration');
  const pcm = Buffer.alloc(44 + samples * 2);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(pcm.length - 8, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22); pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 4, 28);
  pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(samples * 2, 40);
  const meter = () => ({ peak: 0, sum: 0, dc: 0, samples: 0, mid: 0, side: 0, lowMid: 0, lowSide: 0 });
  const sections = document.data.sections.map(s => ({ name: s.name, startSeconds: s.beat * 60 / document.data.bpm,
    endSeconds: (s.beat + s.length) * 60 / document.data.bpm, ...meter() }));
  const total = meter(); let tailPeak = 0, rng = 0x42574d58, lowL = 0, lowR = 0, sectionIndex = 0;
  const alpha = 1 - Math.exp(-2 * Math.PI * 80 / rate);
  const random = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
  const measure = (m, l, r, mid, side, lowMid, lowSide) => {
    m.peak = Math.max(m.peak, Math.abs(l), Math.abs(r)); m.sum += l * l + r * r; m.dc += l + r; m.samples += 2;
    m.mid += mid * mid; m.side += side * side; m.lowMid += lowMid * lowMid; m.lowSide += lowSide * lowSide;
  };
  for (let frame = 0; frame < frames; frame++) {
    const l = data.readFloatLE(frame * 8), r = data.readFloatLE(frame * 8 + 4);
    assert(Number.isFinite(l) && Number.isFinite(r) && Math.max(Math.abs(l), Math.abs(r)) < 1, `Invalid/clipped frame ${frame}`);
    lowL += alpha * (l - lowL); lowR += alpha * (r - lowR);
    const mid = (l + r) / 2, side = (l - r) / 2, lowMid = (lowL + lowR) / 2, lowSide = (lowL - lowR) / 2;
    measure(total, l, r, mid, side, lowMid, lowSide);
    const time = frame / rate;
    while (sectionIndex < sections.length && time >= sections[sectionIndex].endSeconds) sectionIndex++;
    if (sectionIndex < sections.length) measure(sections[sectionIndex], l, r, mid, side, lowMid, lowSide);
    if (frame >= frames - rate / 10) tailPeak = Math.max(tailPeak, Math.abs(l), Math.abs(r));
    for (let c = 0; c < 2; c++) {
      const v = c ? r : l, dither = v === 0 ? 0 : random() - random();
      pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767 + dither))), 44 + (frame * 2 + c) * 2);
    }
  }
  const db = v => Number((20 * Math.log10(Math.max(1e-12, v))).toFixed(2));
  const summarize = m => ({ peakDbFS: db(m.peak), rmsDbFS: db(Math.sqrt(m.sum / m.samples)),
    crestDb: db(m.peak / Math.sqrt(m.sum / m.samples)), dcOffset: m.dc / m.samples,
    sideToMidDb: db(Math.sqrt(m.side / Math.max(m.mid, 1e-20))), low80SideToMidDb: db(Math.sqrt(m.lowSide / Math.max(m.lowMid, 1e-20))) });
  assert(total.peak <= 10 ** (-1.2 / 20) + .00002, 'Master sample-peak ceiling');
  assert(tailPeak < .0001, 'Ending must decay/fade to silence');
  for (const s of sections) assert(s.sum / s.samples > 1e-8, `Silent section: ${s.name}`);
  const report = { title: document.data.title, seconds: frames / rate, sampleRate: rate, channels, ...summarize(total), final100msPeakDbFS: db(tailPeak),
    sections: sections.map(s => ({ name: s.name, startSeconds: s.startSeconds, endSeconds: s.endSeconds, ...summarize(s) })) };
  fs.writeFileSync(path.join(out, `${slug}.wav`), pcm);
  fs.writeFileSync(path.join(out, `${slug}-render.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  console.log(`Listening copy: ${path.join(out, `${slug}.wav`)}`);
  return report;
}
