import { hz, range, seconds, unit } from './builder.mjs';

// Each part has search tags and a playing tip. Voices also specify the output
// trim, amplitude envelope and a timbre control (node, input, port, range, label).
// The extractor reads all synthesis parameters, including stereo pairs, from the track.
const tune = node => [node, 'b', 'tune', hz(28, 110), 'Tune · Hz'];
const tone = node => [node, 'cutoff', 'tone', hz(), 'Tone · Hz'];
const sweep = node => [node, 'b', 'sweep', hz(0, 14000), 'Filter sweep · Hz'];
const rate = node => [node, 'frequency', 'rate', hz(.03, 12), 'Rate · Hz'];
const decay = node => [node, 'decay', 'colorDecay', seconds(5), 'Tone decay · seconds'];
const amount = (node, max, label) => [node, 'amplitude', node, range(0, max, 'power'), label];
const vibrato = ['vibrato', 'depth', 'vibrato', range(0, .025), 'Vibrato depth'];

export const collections = {
  'race-condition': {
    kick: ['percussion kick drum', 'A sharp beater and two pitch drops lead into a saturated sine kick. Tune sets the resting pitch.', .5, 'body', tune('fundamental')],
    snare: ['percussion snare drum', 'A pitched shell and rattling wires with a short stereo flam. Tone moves the wire resonance.', .5, 'gate', tone('rasp')],
    pins: ['percussion hi-hat metal', 'Phase-modulated metal under a layer of hiss. Shorten the note to close the hat.', .85, 'pedal', amount('alloy', .25, 'Metal')],
    toms: ['percussion tom drum', 'Play a descending fill on these pitched toms. A bending rim tone modulates the drum head.', .6, 'decay', decay('fall')],
    relay: ['percussion click modal', 'A tiny noise burst strikes five resonant modes. Play high notes for a mechanical tick.', .29, 'stop', ['ratchet', 'structure', 'structure', unit, 'Mode spacing']],
    bits: ['synth keys fx radio', 'Short digital beeps with a dusty radio edge. Vary note lengths to tap out a code.', .75, 'bit', amount('static', .45, 'Static')],
    thread: ['synth pluck arp', 'Saw and pulse pluck for fast arpeggios. Accents open the resonant filter.', .5, 'mute', sweep('bite')],
    mirror: ['synth pluck arp wavetable', 'A bright copper attack fades to a hollow pluck. Try it above Thread A.', .85, 'length', decay('hammer')],
    sub: ['bass sub wavetable', 'A round sub with two quiet upper harmonics and soft saturation. Play in the low octaves.', .55, 'hold'],
    motor: ['bass synth distortion formant', 'Detuned saws and a phase-modulated octave through heavy drive. Sweep cutoff to move the vowel.', .65, 'gate', sweep('travel')],
    horn: ['synth brass horn stereo', 'Wide, driven synth brass with a scooped attack. Hold a low chord and open the cutoff.', .55, 'breath', decay('lip')],
    fault: ['percussion impact fx noise', 'A pitched impact falls through a cloud of pink noise. Trigger low notes for a long rumble.', .6, 'tail', decay('drop')],
    glass: ['keys electric-piano pm stereo', 'Touch-sensitive glass piano with a ringing upper pair. Stronger strikes bring out the tine.', .22, 'damper', amount('tine', .65, 'Tine depth')],
    cipher: ['lead bowed wavetable synth', 'A three-frame bowed lead with a small pitch scoop. Hold notes to bring in vibrato.', .5, 'phrase', vibrato],
    bows: ['strings bowed staccato', 'Short bow strokes with a trace of pink noise. Play harder for a brighter attack.', .45, 'stroke', sweep('motion')],
    vault: ['strings pad stereo pwm', 'Slow string ensemble with drifting saws and pulse-width modulation. Overlap chords for a continuous swell.', .45, 'swell', rate('chorus')],
    fan: ['ambient drone noise fx', 'Pitched fan blades behind filtered pink noise. Rate changes the movement of the air.', .9, 'power', rate('gusts')],
    wire: ['ambient strings metal fx', 'A thin steel tone with unsteady stereo tuning. Hold high notes to hear the scrape develop.', 1, 'ring', rate('friction')],
    rise: ['fx riser noise rhythmic', 'Pulsing stereo noise. Sweep cutoff upward during a held note for a build. The pulse starts at 8 Hz.', .65, 'lift', rate('pulse')],
    vent: ['percussion crash noise fx', 'A bright burst of air with a falling filter. A tap plays the full tail.', .85, 'tail', decay('splash')],
    hall: ['reverb hall stereo', 'Long, dark hall with staggered early arrivals. Starts fully wet for a send.'],
    taps: ['delay echo stereo', 'Filtered stereo repeats spaced three and five sixteenths apart at 120 BPM. Starts fully wet for a send.'],
    room: ['reverb room stereo', 'Short, bright chamber for drums. Starts fully wet for a send.'],
  },
  'someone-else-is-here': {
    lamp: ['keys pluck arp wavetable', 'A nylon-like pluck with a soft finger noise. Velocity moves through three harmonic frames.', .55, 'damping', decay('plectrum')],
    copy: ['keys pluck arp pm', 'A short electric pluck with a thin pulse doubling the attack. Try alternating with Anglepoise.', .6, 'short', amount('phase', .5, 'Metal depth')],
    felt: ['keys piano felt modal wavetable', 'Felt piano with a soft hammer, resonant bridge and stretched upper strings. Try quiet, sustained chords.', .22, 'pedal', ['hammer', 'brightness', 'hardness', unit, 'Hammer hardness']],
    negative: ['keys reverse pad wavetable', 'A reversed bell swell that cuts off quickly on release. Hold for two seconds to reach the crest.', .7, 'inhale', ['bloom', 'attack', 'bloom', seconds(5), 'Bloom · seconds']],
    earth: ['bass sub wavetable', 'Soft-edged sub bass with a slow onset. Play low and raise the cutoff for more harmonics.', .55, 'hold'],
    motor: ['bass distortion synth pwm', 'A grinding stereo bass with a moving pulse and phase modulation. Drive sets the overload in dB.', .6, 'weight', rate('pressure')],
    bow: ['strings bowed solo wavetable', 'Solo bowed string with a sliding attack, rosin noise and delayed vibrato. Hold a note to hear the pitch settle.', .45, 'bow', vibrato],
    screen: ['strings pad stereo', 'Two drifting string sections with a slow change in bow pressure. Leave space for the long release.', .48, 'rise', rate('breathing')],
    foot: ['percussion kick drum', 'A deep kick with a felt beater. Lower cutoff to push the impact into the distance.', .5, 'thud', tune('pitch')],
    strike: ['percussion snare noise layer', 'A saturated stereo noise snap. Layer it over Footfall for a sharp attack.', .65, 'paper', decay('contact')],
    steam: ['ambient noise fx riser', 'Pink and white noise through a driven bandpass. Sweep cutoff over a long held note.', .9, 'valve', amount('air', .6, 'White noise')],
    links: ['percussion metal modal', 'A struck metal rattle with seven resonant modes. Use short notes at different pitches.', .44, 'rattle', ['links', 'structure', 'structure', unit, 'Mode spacing']],
    room: ['ambient noise drone wavetable', 'Unsteady electrical hum, pink noise and sparse crackles. Hold a bass note for room tone.', .9, 'mains', amount('dust', 1, 'Crackle')],
    cable: ['ambient riser metal fx', 'A slow cable scrape that climbs toward the played pitch. Hold for seven seconds to complete the glide.', 1.4, 'lift', ['pull', 'attack', 'glide', seconds(10), 'Glide · seconds']],
    alarm: ['ambient drone synth wavetable', 'A detuned warning tone with an evolving upper octave. Hold a low note and open the filter.', .55, 'bloom', ['tone', 'attack', 'rise', seconds(5), 'Harmonic rise · seconds']],
    slab: ['percussion impact modal fx', 'A heavy metallic slam with a falling low tone. Tap a bass note and let the steel ring out.', .65, 'tail', decay('drop')],
    well: ['reverb hall stereo', 'Very long, dark reverb with slowly drifting stereo predelay. Starts fully wet for a send.'],
    reflection: ['delay echo stereo', 'Dark dotted-eighth and quarter-note repeats at 108 BPM. Starts fully wet for a send.'],
    tile: ['reverb room stereo', 'A tight stereo slap and a short tiled room for percussion. Starts fully wet for a send.'],
  },
  'night-ferry': {
    kick: ['percussion kick drum house', 'A layered knock and a slower slide down to F♯. Tune sets the resting pitch of the kick.', .5, 'tail', tune('tune')],
    snap: ['percussion snare drum', 'A pitched head, ringing rim and bright snare wires through saturation. Play higher notes for rolls.', .55, 'gate', tone('rattle')],
    clap: ['percussion clap stereo', 'A cupped handclap with a stereo slap. Play harder to bring out the room tail.', .55, 'room', tone('cupped')],
    open: ['percussion hi-hat open metal', 'An airy, pitched hat with a metallic edge. Use note length to work the pedal.', .9, 'foot', amount('plate', .25, 'Metal')],
    tick: ['percussion hi-hat closed noise', 'A short closed hat that gets brighter with velocity. Try alternating hard and soft sixteenths.', 1, 'pedal', sweep('lift')],
    sand: ['percussion noise shaker stereo', 'Stereo dust shaker with a soft wrist motion. Edit left and right grain density independently.', 1, 'wrist', ['grains', 'density', 'density', hz(100, 40000), 'Grains per second']],
    wood: ['percussion wood block', 'A hollow pitched block with a short stick transient. Play in the upper octaves for rim clicks.', .22, 'mute', ['stick', 'brightness', 'hardness', unit, 'Stick hardness']],
    tom: ['percussion tom conga', 'A pitched hand drum with a bending membrane and a sharp slap. Try syncopated low and high pairs.', .24, 'damp', decay('flex')],
    bass: ['bass house wavetable', 'A rounded bass with a short pulse-wave bite on accents. Leave gaps between offbeats.', .55, 'length', decay('pluck')],
    stab: ['keys house chords wavetable', 'Detuned brass and organ drawbars through a touch-sensitive filter. Play short, syncopated chords.', .5, 'damper', sweep('hardness')],
    keys: ['keys electric-piano pm chorus stereo', 'Electric piano with a velocity-sensitive tine, detuned chimes and shared stereo chorus.', .135, 'pedal', amount('tine', .7, 'Tine depth')],
    pad: ['strings pad pwm stereo', 'A slow string pad with tape drift and a bright upper octave. Open the cutoff as the chord swells.', .4, 'breathe', rate('width')],
    arp: ['synth pluck arp house', 'A bright saw pluck with a narrow octave pulse. Accents open the filter on fast runs.', .37, 'gate', sweep('open')],
    lead: ['lead house wavetable stereo', 'A central reed tone flanked by stereo saws. Hold the melody to bring in delayed vibrato.', .36, 'tongue', vibrato],
    vox: ['vocal formant synth', 'A breathy saw with two vowel resonances moving in opposite directions. Play short vocal answers.', .6, 'length', decay('mouth')],
    horn: ['synth brass horn pad', 'Low brass with a slow pitch scoop and a swelling upper octave. Hold low intervals.', .36, 'swell', ['air', 'attack', 'swell', seconds(4), 'Brass swell · seconds']],
    wind: ['fx noise riser stereo', 'A slow stereo noise swell. Sweep cutoff from low to high, then release for a quick cut.', .95, 'rise'],
    wash: ['percussion crash noise stereo', 'White and pink noise wash with a long falling cutoff. A tap triggers the full splash.', .8, 'ebb', decay('splash')],
    plate: ['reverb plate stereo', 'A bright drum plate with short stereo reflections. Starts fully wet for a send.'],
    tape: ['delay echo stereo', 'Dotted eighth on the left and straight eighth on the right at 120 BPM. Starts fully wet for a send.'],
    sky: ['reverb hall stereo', 'A wide hall with gently modulated predelay and a softened top end. Starts fully wet for a send.'],
  },
};
