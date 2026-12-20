// A pitched hardstyle kick. One phase-continuous oscillator carries the
// falling punch and the second, rising wave of sub. No sampled audio.
const hp = { mode: 'highpass' }, bp = { mode: 'bandpass' };

export const deepKick = {
  id: 'kick', name: 'Undertow kick', bus: 'beat', voices: 2, level: .94, pan: 0, sends: { room: .054 },
  build({ add, pitch, velocity, gate, hit, env, plus, times, finish, post, motion }) {
    // Stretch the pitch fall, dip and return together when the score leaves
    // six or more sixteenths between attacks. Keep the click at normal speed.
    const soft = plus('soft-strike', times('velocity', velocity, -6.4), 4.9);
    const scale = add('time', 'crossfade', { a: 1, b: 1.76, mix: soft });
    const length = (id, seconds) => times(id + '-time', scale, seconds);
    const key = hit('punch', length('key', .062), -.32, 0);
    add('key-out', 'group.output', { in: key }, { port: 'punch', kind: 'signal' });

    const snap = times('snap', hit('snap-fall', .012, -.78, 0), 645);
    const pitchFall = times('sweep', hit('pitch-fall', length('pitch', .068), -.41, 0), 156);
    const core = add('piston', 'oscillator', { frequency: [pitch, pitchFall, snap] });
    const nose = hit('front', length('front', .081), .74, .0003);
    const returnWave = env('return', length('swell', .207), .155, .96, .014, -.25, .61);
    const sub = times('sub', core, [times('thud', nose, .8), times('pressure', returnWave, 1.11)]);

    // Air and a short falling ring make a rounded, hollow attack. These
    // decay independently of the sub and are still present on short rolls.
    const dust = add('air', 'exciter.burst', { gate, duration: .063, brightness: .66, amplitude: 1.28 });
    const pop = add('knock', 'oscillator.phase', {
      frequency: plus('rim', times('knock-bend', hit('rim-fall', .024, -.5, 0), 1380), 510),
      feedback: .091,
    });
    const tok = times('tok', pop, hit('contact', .041, -.57, .0003));
    const box = add('shell', 'filter.svf', { in: [dust, tok], cutoff: 1580, q: 1.68 }, bp);
    const transient = add('impact', 'saturator', { in: [dust, tok, box], drive: 6.5, trim: -3.1 });
    const crack = times('crack', transient, hit('edge', .061, -.43, .00025));

    // Two bands of distortion. The low harmonics sustain the note on small
    // speakers. The band above them moves back in, then recedes under the sub.
    const clip = add('diodes', 'saturator', { in: core, drive: 19, bias: .91 });
    const top = add('cut', 'filter.svf', { in: clip, cutoff: 112, q: .68 }, hp);
    const body = add('weight', 'filter.svf', { in: top, cutoff: 280, q: .81 });
    const bass = times('chest', body, [times('strike', nose, .29), times('harmonics', returnWave, .51)]);
    const arch = hit('flare', length('dim', .101), .01, length('flare', .128));
    const throat = plus('throat', times('open', arch, 374), 587);
    const bark = add('bark', 'filter.svf', { in: top, cutoff: throat, q: 3.6 }, bp);
    const grit = add('overload', 'saturator', { in: [bark, times('feed', top, .105)], drive: 20.1 });
    const buzz = add('bite', 'filter.svf', { in: grit, cutoff: 862, q: .76 }, hp);
    const snarl = add('snarl', 'filter.svf', { in: buzz, cutoff: 1060, q: 2.63 }, bp);
    const hiss = add('sizzle', 'filter.svf', { in: buzz, cutoff: 2370, q: 3.14 }, bp);
    const throatMix = add('return-drive', 'saturator', { in: [buzz, snarl, hiss], drive: 5.2 });
    const rasp = times('rasp', throatMix, plus('floor', [times('grind', arch, .325), times('chiff', key, .29)], .048));
    const gateShape = env('gate', .00035, .01, 1, .018);
    const octave = add('octave', 'oscillator', { frequency: times('double', pitch, 2), amplitude: .157 });
    const shoulder = times('shoulder', octave, returnWave);
    const mix = finish([sub, shoulder, bass, crack, rasp], gateShape);
    const drive = motion('heat', 'Kick · warmth', [[0, 1], [7, 1], [8, 2], [16, 3.2], [24, 2.4],
      [39, 3.4], [40, 2.5], [55, 3.5], [56, 1], [75, 1], [80, 3.8], [88, 2.5], [96, 3.8],
      [104, 1], [111, 1], [112, 3], [128, 3.8], [140, 2.5]], 2.5);
    const glue = post('transformer', 'saturator', { in: mix, drive, mix: .55, trim: -2.35 });
    return post('cabinet', 'filter.svf', { in: glue, cutoff: 10300, q: .68 });
  },
};
