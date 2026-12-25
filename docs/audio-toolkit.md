# Audio toolkit and factory presets

The built-in preset browser includes 162 portable factory presets. They are embedded in the web frontend and instantiate as ordinary graph nodes on either a local WASM engine or a native WebSocket engine. No plugins, device bindings, downloads or sample assets are required. Each inserted copy is independently editable. The song presets start at revision 1. Existing presets keep their IDs and revisions.

## False Memory

Search **Presets** for `dx7` to find sixteen modern six-operator FM instruments.
[The playing guide](../examples/false-memory.md) explains the velocity response,
operator routing and controls. [Wish You Were Here in 2086](../examples/false-memory.json)
uses all sixteen synths and four existing drum sounds at 100 BPM.

## Prom Night ’86

Search **Presets** for `prom-night-86` to find thirteen synth instruments and three
electronic drums. [The playing guide](../examples/prom-night-86.md) covers
the FM piano, stereo pads, keytar, gated snare and the rest of the bank.
Open [One Last Lap](../examples/prom-night-86.json) in Arrange to hear all
sixteen presets, or launch a section in Live. Laserdisc Arp requires Play.

## Sounds from the example tracks

Search **Presets** by track title or tag to find the individual sounds. The names match the instruments and effects in **Patch**.

| Track and search tag | MIDI voices | Delay and reverb sends |
| --- | --- | --- |
| [Race Condition](../examples/race-condition.md) · `race-condition` | 20, including Glass key, Cipher, Thread A and Thread B | Turbine hall, 3 + 5 echo, Steel chamber |
| [Someone Else Is Here](../examples/someone-else-is-here.md) · `someone-else-is-here` | 16, including Anglepoise, Una corda, Steam pipe and Fire door | Lift shaft, Ghost notes, Early reflections |
| [Night Ferry](../examples/night-ferry.md) · `night-ferry` | 18, including Pool lights, Undercurrent, Keel and Vapour | Drum plate, Dotted echo, Sea mist |

Connect a keyboard or sequencer to `midi` and route `audio` to a mixer channel.
Each voice keeps its original polyphony. Where the track processes the summed
voices, open the group to edit the instrument and its shared effects separately.
The level control leaves headroom for chords. Filter, drive and gain automation
become controls set to the track’s idle values. Try sweeping cutoff on Headwind
or Stack overflow over a sustained note. Patterns, pan, buses and sends stay
in the song.

The nine return effects use `in` and `out` and start fully wet for use on a send.
For an insert, lower `mix` to bring back the dry signal. Echo times are in
seconds at the original tempo. Edit the left and right times independently
when changing tempo.

## 808 and 909 drum machines

Choose **Presets → Percussion → 808 drum machine** or **909 drum machine**.
Connect a sequencer or keyboard to `midi` and send `audio` to a mixer channel.
Both synthesized kits use the same note map on every MIDI channel. Switch
between them to compare the 808's long sine kick and metallic hats with the
909's tighter kick and brighter snare.

| MIDI note | Sound |
| --- | --- |
| 35, 36 | Short kick, main kick |
| 37, 38, 39, 40 | Rimshot, snare, clap, electric snare |
| 41, 43, 45, 47, 48, 50 | Toms from low to high |
| 42, 44, 46 | Closed, pedal and open hi-hat |
| 49, 51 | Crash, ride |
| 56, 70, 75 | Cowbell, maracas, claves |

Try 36 and 42 together, then 38 and 39. Velocity controls each hit's level.
Short notes let the sound decay fully. Each new hat stroke cuts off the
previous one. Unlisted notes are silent.

The eight controls set kick, snare, clap, hat, tom, cymbal, percussion and
overall levels. Open the group to edit the instruments or the numbered
`midi.filter` nodes. For a single pad, set **Lowest note** and **Highest
note** to the same number. Toms use note pitch for tuning and hats use it
for decay, so remapping those pads also changes their sound.

## Electro packs and factory showcase

[Miami Pressure / B-Boy Voltage](../examples/electro-packs.md) supplies seven
one-shot drum voices and five electro bass, formant-vocal and FX instruments,
individual portable files, and two editable eight-bar demo grooves at 132/124 BPM.
Search the preset browser for `miami-pressure` or `bboy-voltage`.

Load [factory-showcase.json](../examples/factory-showcase.json) and press Play for a sixteen-beat arrangement of bass, stereo pad, plucked strings and percussion through echo, hall and output processing at 112 BPM. The echo time changes at beats 7 and 11 to demonstrate the rubberband response. Notes end after one pass; effect tails continue. Pattern banks also make the parts available in Live. Audio goes through a mixer channel and Mixer Sum to Master.

## Nodes

Open [generator-showcase.json](../examples/generator-showcase.json) and press Play
to hear Phase metal, Morph reed, Wooden modes and Struck alloy in four consecutive
eight-beat sections. They play dry so the source differences remain clear. All
four presets are also available independently in the instrument library.

The new presets pass default and eight-voice renders plus every exposed control
at both endpoints. Native and browser WASM also pass spectral/tuning, burst
timing, state migration and voice-stealing checks. In the existing coherent
4,558.59375 Hz/48 kHz spectral fixture, the corrected triangle has 0.01732 times
the folded energy of the naive triangle; this is a fixture result, not a
universal alias-rejection specification. See [tiny-export measurements](tiny-export.md#generator-expansion-2026-10-02)
for actual payload sizes.

| Node | Behavior and units |
| --- | --- |
| `noise.color` | White, pink, brown or blue noise selected in node settings; amplitude is linear. Pink uses eight held octave rows plus white noise; blue differences that pink signal. Their approximate slopes cover a limited band, not the entire audible spectrum at every sample rate. Brown is a leaky integrator with a roughly 20 Hz corner. All are bounded to ±1 before amplitude; colors have different RMS levels. Seeds are deterministic and reset per note. |
| `noise.dust` | Bipolar one-sample random impulses. Density is expected events per second (0…sample rate); at most one event per sample. Nonzero amplitudes are uniform in −amplitude…+amplitude. Useful for shakers, rattles and resonator excitation. |
| `envelope.percussive` | Rising-edge trigger, attack 0…10 s, decay 0…30 s, and independent attackCurve/decayCurve −1…1. The complete hit is latched on the trigger, so note-off and subsequent parameter changes leave it running. Retriggers start from the current value. Held triggers do not repeat. Zero-time stages advance immediately; zero attack and zero decay produce silence. |
| `resonator.string.stiff` | Extends the string loop with first-order allpass dispersion and a pickup comb. The first six inputs retain the original string's units; stiffness 0…1 stretches upper partials, with fundamental phase-delay compensation. Pickup 0.02…0.5 moves from bridge toward center and cancels different harmonics. Loop writes are bounded to ±4 to contain extreme excitation/modulation. A distinct operator preserves existing string patches. |
| `oscillator.wavetable` | Procedural harmonic oscillator. Frequency in Hz (±0.49 × sample rate), amplitude, and audio-rate position 0…1 across 1…8 frames. Each frame has 32 signed 16-bit sine-harmonic amplitudes. Six pitch-filtered levels (32/16/8/4/2/1 harmonics) crossfade before the highest partial reaches 0.45 × sample rate; phase and frame interpolation are linear. Tables are generated once per distinct bank and shared by all voices. Fast frequency or position modulation can still alias; no oversampling. |
| `adsr.curved` | Gate, attack/decay/release in seconds (0…10), sustain 0…1, and independent attackCurve/decayCurve/releaseCurve −1…1. Negative curves move quickly initially; positive curves start slowly. Zero matches linear ADSR exactly. Stages reach their endpoints in the specified duration; zero durations advance immediately and retriggers start at the current level. |
| `oscillator.phase` | Sine oscillator with audio-rate phase input in **cycles** (0.25 = quarter turn) and bipolar local feedback, −1…1 cycles. Frequency is Hz, limited to ±0.49 × sample rate. Feedback averages the preceding two raw sine samples and is independent of output amplitude. Zero phase/feedback reproduces the existing sine oscillator. Strong PM/feedback can alias; there is no oversampling. |
| `oscillator.morph` | Audio-rate triangle → saw → pulse: shape 0, 0.5, 1 respectively, with linear interpolation between endpoints. Pulse width is 0.01…0.99. PolyBLAMP corrects triangle corners; PolyBLEP corrects saw/pulse edges. Frequency is Hz, limited to ±0.49 × sample rate. Fast FM, shape or width modulation can still alias. |
| `exciter.burst` | Positive gate edge starts a deterministic filtered-noise burst with a squared falling envelope. Duration is latched at the trigger, 0…0.1 seconds; zero produces one sample. Falling gate does not choke it; another rising edge retriggers it. Brightness 0…1 changes the lowpass, amplitude sets output level. Per-voice noise resets deterministically on note start. |
| `resonator.modal` | Externally excited bank of 1…16 damped modes (node setting, default 8). Frequency is the fundamental in Hz, 20…0.45 × sample rate. Structure 0…1 stretches harmonic ratios as `n * sqrt((1 + structure*n*n)/(1 + structure))`. Decay is fundamental RT60, 0.01…30 seconds; damping shortens upper-mode tails. Brightness weights the excitation of upper modes. Modes fade between 0.45 and 0.49 × sample rate and are suppressed above that. No sample assets; five state/coefficient floats per mode plus the renderer's storage bookkeeping. |
| `envelope.follow` | Peak or RMS level, with attack/release in seconds. RMS smooths squared samples and takes the square root. Time controls are one-pole time constants (63.2% of a step after one time constant). Channels are independent. |
| `slew` | Smooth any signal with separate rise/fall time constants in seconds. Zero is immediate. |
| `amplitude.toDb`, `db.toAmplitude` | Linear amplitude ↔ dB; logarithmic silence floors at -120 dB. Conversion to amplitude bounds its input to -120…+60 dB. |
| `dynamics.curve` | Linear detected level to linear gain: threshold in dB, ratio 1…100, soft knee in dB. Compose with a follower and gain node for custom compression. |
| `compressor` | Stereo/multichannel-linked peak detection, threshold/ratio/knee, attack/release and makeup dB. An unconnected sidechain follows the audio input; a connected sidechain replaces it, including an explicitly connected silent signal. `gain` is the shared linear gain including makeup. |
| `limiter` | Linked sample-peak limiter. Ceiling in dBFS, release in seconds. Lookahead is a node setting, 0…20 ms (default 5). Gain reduction ramps ahead of peaks; a peak hold covers the delayed sample. `gain` exposes the shared linear gain. |
| `saturator` | Tanh soft saturation, with drive/trim in dB, bias and wet/dry. First-order antiderivative anti-aliasing reduces folded harmonics. |
| `wavefolder` | Sine folding with the same controls and antiderivative treatment. |
| `dc.block` | DC-rejecting first-order high-pass; cutoff in Hz, default 10. Useful after asymmetric shaping. |
| `delay` | Wet-only fractional delay, 1 sample…2 seconds, feedback limited to ±0.999. Delay time follows its target with a 50 ms time constant. The read head moves continuously: increasing time bends pitch down, decreasing it bends pitch up. There is no dual-tap crossfade that hides the pitch bend. |
| `resonator.string` | Karplus–Strong-style filtered fractional-delay loop. Frequency in Hz (20…sample rate/5), gate rising edge triggers a one-period noise excitation, pluck controls its level, and an external excitation input can strike or continuously excite the resonator. Decay in seconds, brightness 0…1. Loop-filter phase delay is compensated for tuning. Interpolation and brightness also shorten high-frequency decay. |
| `lfo` | Sine/triangle/saw/square, rate in Hz, depth, offset and rising-edge reset. Per-voice phase resets on note start. Rate is bounded to ±100 Hz; discontinuous waveforms are modulation utilities. |
| `sample.hold` | Capture the input on a positive trigger edge and hold it. |
| `random.smooth` | Seeded random targets joined by smoothstep interpolation; frequency in Hz, depth and offset. |
| `crossfade` | Linear dry/wet or signal crossfade, mix 0…1. |
| `filter.allpass` | First-order allpass; frequency in Hz. Cascade and modulate for phasing. |
| `reverb` | Compact stereo four-line feedback-delay network with orthogonal feedback mixing, independent channel delay lengths, damping and dry/wet. Decay is nominal broadband RT60 in seconds; damping shortens the high-frequency tail. Mono input produces stereo output. |

The linked compressor and limiter have one shared set of mono control signals; audio and sidechain inputs may be multichannel. Use separate nodes for independent channel dynamics. Other ordinary signal inputs retain cyclic channel expansion and stereo parameter editing.

## Percussion, noise and richer strings

Open [percussion-strings-showcase.json](../examples/percussion-strings-showcase.json)
for six dry eight-beat sections: Punch kick, Brush snare, Dust shaker, Dispersive
wire, Double course and Rosin wash. Percussion uses brief triggers; the one-shot
envelopes finish each hit. The original drum presets keep their gate-sensitive
behavior. Rosin wash uses noise excitation for a sustained string texture; it
is not a physical bow-friction model.

Noise color is editable in **Settings**. Connect dust to a resonator's excitation
input, or use a percussive envelope to control amplitude and pitch independently.
The one-shot captures both times and curves on each positive trigger edge. A
later positive edge retriggers from its current level, even during decay.

Stiff strings use one compact dispersion section, following the
[allpass phase-delay approach](https://www.dsprelated.com/freebooks/pasp/Dispersive_1D_Wave_Equation.html).
This is a musical approximation rather than a fitted piano-string model. Loop
filtering and interpolation also affect high partials and decay. Pickup filtering
can make some settings much quieter; it does not normalize loudness. Dispersive
wire exposes these controls directly, while Double course pairs two detuned
strings with distinct stereo pickups. At 48 kHz the richer string uses 4,808
history samples per channel and voice: 19,232 bytes of float history plus the
same amount of reset-stamp storage, with no embedded sample data. Place long
shared effects outside instruments as usual.

## Editing harmonic banks

Open [wavetable-showcase.json](../examples/wavetable-showcase.json) for four dry,
eight-beat sections: Spectral drift, Drawbar glass, Vowel current and Prism pluck.
Open an instrument and select **Harmonic bank** to edit its frames. The waveform
preview shows the selected frame at full harmonic bandwidth; playback filters
higher partials according to pitch. Position 0 selects the first frame, 1 the
last, and intermediate values blend adjacent frames. One frame ignores position.

Use the 32 signed sliders, the selected harmonic's numeric amplitude, or Sine,
Saw, Odd and Organ recipes. Duplicate/remove frames to build a bank, then
**Apply wavetable** to publish the draft as one undoable edit. Reload discards a
draft; edits arriving from another client cannot silently overwrite it. Frame
data travels with saved documents and portable presets, without external assets.
An absent bank defaults to one sine frame; an all-zero frame is silent.

Each frame is normalized by the sum of its absolute harmonic amplitudes, shared
across all pitch levels. This bounds the waveform to ±1 before the amplitude
input; reducing every harmonic equally does not reduce loudness. Use amplitude
or an output gain for level changes. Negative coefficients invert harmonic phase.

A full bank contains 512 coefficient bytes, plus a one-byte frame count in the
tiny export. Its generated tables occupy 393,408 bytes (about 384 KiB), shared
across nodes, stereo channels and voices with identical descriptions. There are
at most 32 distinct banks per plan, about 12 MiB of generated table storage at
maximum capacity. Preparation happens before rendering; the audio callback does
not allocate. See [measured player sizes](tiny-export.md#wavetables-and-curved-envelopes-2026-10-02).

## Presets

| Family | Presets |
| --- | --- |
| Basics | Starter synth, Level control, Resonant lowpass, Soft tremolo |
| Synths | Round bass, Wide pad, Bright lead, Glass bell, Velvet keys, PWM strings, Plucked string |
| Electric piano | Amber tines (dry voice), Suitcase studio (shared effects), Amber suitcase (complete instrument) |
| 1980s | [Prom Night ’86](../examples/prom-night-86.md) · 16 presets and a six-section demo |
| Modern FM | [False Memory](../examples/false-memory.md) · 16 presets and a five-section demo |
| New generators | Phase metal, Morph reed, Wooden modes, Struck alloy |
| Wavetables | Spectral drift, Drawbar glass, Vowel current, Prism pluck |
| Percussion | Deep kick, Noise snare, Crisp hi-hat, Punch kick, Brush snare, Dust shaker |
| Drum machines | [808 drum machine, 909 drum machine](#808-and-909-drum-machines) |
| Richer strings | Dispersive wire, Double course, Rosin wash |
| Delay/modulation | Feedback delay, Rubber echo, Stereo echo, Stereo ensemble, Rubber flanger, Silk phaser, Touch wah |
| Reverb | Small room, Soft hall |
| Distortion | Warm drive, Sine fold |
| Dynamics/mastering | Bus compressor, Output limiter, Gentle master |
| MIDI | Major seventh chord, Two octave arpeggio, Octave layer, Keyboard split, Mod wheel to cutoff, Signal to MIDI |

The original synth presets expose MIDI in and audio out, use eight voices, and respond to note velocity and ±2-semitone pitch bend. Bass and lead combine two oscillators with a velocity-sensitive filter envelope. Wide pad layers detuned stereo saws, PWM strings modulates stereo pulse widths, and the FM voices use pitch-scaled, decaying modulation. The original kick, snare and hat presets trigger on any note, with two kick voices and four snare/hat voices to control overlapping hits. Pitch bend is disabled on these drums. Hold drum notes through their decay for a full hit, or shorten the gate to choke them.

Every exposed numeric control has an explicit minimum, maximum, step and slider scale, both on the container and its internal group-input default. Frequency, rate and most timing controls use logarithmic scales; linear amplitude uses power scales; mixes, bipolar values and dB controls use linear scales. These are editor ranges, not clamps on wired modulation. Descriptions specify units. Double-click a group to inspect its construction, change oscillator/filter modes or edit MIDI settings. Stereo echo times and ensemble/PWM rates have independently editable left/right values; modulation delay ranges keep their read heads positive at maximum depth.

MIDI presets appear in their own **MIDI** category. Connect their MIDI ports to a keyboard/sequencer and instrument. The arpeggiator and signal generator require Play and must stay outside instrument voices. MIDI group ports have no numeric defaults or device bindings. See [the MIDI guide](midi.md) for three complete playable examples, including controller mapping and keyboard splitting.

Gentle master combines input gain, DC removal, soft-knee compression, subtle saturation and a sample-peak limiter. Its default ceiling is -1 dBFS. It performs no loudness normalization and makes no true-peak guarantee.

## Timing, tails and quality boundaries

The limiter has the declared lookahead latency. The antiderivative shapers average neighboring samples and align their internal dry path to that response (approximately half a sample at low frequencies). There is no general graph-wide parallel-path latency compensation yet. Keep a mastering chain in series; bypassing it with another parallel path needs deliberate alignment. Musical echo delays remain intentional delays.

Generic feedback still adds 32 samples. The string node runs its short feedback loop internally, so tuning is not constrained by that graph quantum. It is not an arbitrary sample-by-sample feedback subgraph facility.

Instrument voices containing either string, a percussive envelope, modal resonator, burst, delay or reverb can survive note-off and envelope completion. Retirement waits at least two seconds and then for the output tail to fall below -120 dB, with a sixty-second upper bound; voice stealing remains bounded by the instrument voice count. Place shared long reverb/delay effects outside the instrument to avoid multiplying their memory/CPU by the voice count. Existing state migration preserves these DSP histories across unrelated edits.

Antiderivative shaping reduces aliasing; it is not alias-free processing and does not supply graph-wide oversampling. The new reverb is a compact algorithmic room/hall building block. True-peak limiting, general latency compensation, oversampled graph regions, EQ/shelf nodes, granular synthesis and more elaborate reverb algorithms remain follow-up work.

## Regeneration and checks

- `node scripts/generate-presets.mjs` regenerates the library, showcases, electro packs and MIDI examples. The song presets read the three example JSON documents above. After editing a song generator, regenerate its example before rebuilding the library. [The catalog](../scripts/presets/song-catalog.mjs) sets tags, playing tips, output levels and control choices. [The extractor](../scripts/presets/song-presets.mjs) reads the synthesis graphs and effects directly from each track.
- `node scripts/test-factory-presets.mjs --ranges` validates all factory packages with the native engine, renders audio and MIDI presets through suitable harnesses, stresses polyphony (including instruments inside complete racks), compares song voices and wavetable banks with their sources, checks stereo output and renders every exposed audio control at both endpoints. It checks every drum pad, unmapped notes, velocity and hi-hat choking. It also renders the showcases, feedback-delay and three MIDI examples. Add `--electro` to focus on the twelve electro voices and two grooves, including short-trigger tail checks. Set `SQRCTL_NATIVE` to choose the native CLI (default `build/native/sqrctl[.exe]`). WAV previews and peak/RMS measurements go to `build/preset-renders`. Default and polyphonic renders must remain below full scale. Endpoint stress permits up to 4 linear amplitude, since user gain/resonance settings can exceed unity.
- [False Memory](../scripts/presets/false-memory.mjs) and [its demo](../scripts/presets/false-memory-example.mjs) are generated together. Use `node scripts/test-factory-presets.mjs --fm --ranges` to check the operator graphs, portable files, velocity response, control ranges and demo audio. Run `node web/scripts/song-browser-test.cjs false-memory` for WASM playback and save/load.
- `node scripts/generate-presets.mjs` also builds Prom Night ’86 from [the voices](../scripts/presets/prom-night.mjs) and [the demo](../scripts/presets/prom-night-example.mjs). Run `node scripts/test-factory-presets.mjs --prom --ranges` to verify the portable files and render this bank and its demo. Run `node web/scripts/song-browser-test.cjs prom-night-86` to check playback and save/load in WASM.
- [Amber Hour](../examples/amber-hour.md) demonstrates the electric-piano collection in a complete 64-bar song. `node scripts/generate-amber-hour.mjs --render` writes its patch, portable suitcase preset and a metered 48 kHz stereo WAV; `node web/scripts/song-browser-test.cjs amber-hour` checks every section in WASM and verifies pattern/clip save-load.
- `npm --prefix web run test:factory` tests insertion, undo, slider metadata and example playback/save/load using WASM. Pass a native server executable after `--` to test WebSocket mode; `SQRCTL_WEBROOT` overrides the default `build/native/web` bundle.
- Native/WASM behavior tests cover harmonic synthesis, pitch filtering, frame interpolation, curved envelope timing, fractional timing, pitch bending, callback splitting, dynamics calibration, linked limiting, RMS, DC rejection, anti-aliasing, reverb decay, string tuning and state migration. Render callbacks use preallocated storage throughout.

Render-plan ABI is 14 (readers also accept 9–13). Rebuild the worker, worklet and native renderer together; document and JSON protocol formats remain version 1.
