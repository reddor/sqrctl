# Audio toolkit and factory presets

The built-in preset browser includes nineteen new, portable factory groups in addition to the original starter synth, level utility and feedback-delay example. They are embedded in the web frontend and instantiate as ordinary graph nodes on either a local WASM engine or a native WebSocket engine. No plugins, device bindings, downloads or sample assets are required. Each inserted copy is independently editable.

Load `examples/factory-showcase.json` and press Play for a sixteen-beat arrangement of bass, stereo pad, plucked strings and percussion through echo, hall and output processing. The echo time changes at beats 7 and 11 to demonstrate the rubberband response. The arrangement stops after one pass; effect tails continue.

## Nodes

| Node | Behavior and units |
| --- | --- |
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

## Presets

| Family | Presets |
| --- | --- |
| Synths | Round bass, Wide pad, Bright lead, Glass bell, Plucked string |
| Percussion | Deep kick, Noise snare, Crisp hi-hat |
| Delay/modulation | Rubber echo, Stereo echo, Stereo ensemble, Rubber flanger |
| Reverb | Small room, Soft hall |
| Distortion | Warm drive, Sine fold |
| Dynamics/mastering | Bus compressor, Output limiter, Gentle master |

Instrument presets expose MIDI in and audio out, use eight voices, and respond to note velocity. Percussion triggers on any note. Public controls include useful ranges and defaults; double-click a group to inspect or change its construction. Effect presets expose audio in/out and their main controls. Stereo echo uses two independently editable time values.

Gentle master combines input gain, DC removal, soft-knee compression, subtle saturation and a sample-peak limiter. Its default ceiling is -1 dBFS. It performs no loudness normalization and makes no true-peak guarantee.

## Timing, tails and quality boundaries

The limiter has the declared lookahead latency. The antiderivative shapers average neighboring samples and align their internal dry path to that response (approximately half a sample at low frequencies). There is no general graph-wide parallel-path latency compensation yet. Keep a mastering chain in series; bypassing it with another parallel path needs deliberate alignment. Musical echo delays remain intentional delays.

Generic feedback still adds 32 samples. The string node runs its short feedback loop internally, so tuning is not constrained by that graph quantum. It is not an arbitrary sample-by-sample feedback subgraph facility.

Instrument voices containing a string, delay or reverb can survive note-off and envelope completion. Retirement waits at least two seconds and then for the output tail to fall below -120 dB, with a sixty-second upper bound; voice stealing remains bounded by the instrument voice count. Place shared long reverb/delay effects outside the instrument to avoid multiplying their memory/CPU by the voice count. Existing state migration preserves these DSP histories across unrelated edits.

Antiderivative shaping reduces aliasing; it is not alias-free processing and does not supply graph-wide oversampling. The new reverb is a compact algorithmic room/hall building block. True-peak limiting, general latency compensation, oversampled graph regions, EQ/shelf nodes, wavetable/granular synthesis and more elaborate reverb algorithms remain follow-up work.

## Regeneration and checks

- `node scripts/generate-presets.mjs` regenerates the library and showcase.
- `node scripts/test-factory-presets.mjs` renders all nineteen factory graphs; set `SQRCTL_NATIVE` to choose the native CLI. WAV previews and level measurements go to `build/preset-renders`.
- `npm --prefix web run test:factory` tests insertion, undo and public controls using WASM. Pass a native server executable after `--` to test WebSocket mode.
- Native/WASM behavior tests cover fractional timing, pitch bending, callback splitting, dynamics calibration, linked limiting, RMS, DC rejection, anti-aliasing, reverb decay, string tuning and state migration. Render callbacks use preallocated storage throughout.

Render-plan ABI is 5. Rebuild the worker, worklet and native renderer together; document and JSON protocol formats remain version 1.
