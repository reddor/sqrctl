# Blackwater Array

An original dark drum-and-bass example: dissonant choir pads and inharmonic fog
above a mono sub, tearing stereo Reese bass and distorted FM responses. Chopped
two-step drums, ghost snares, shuffled hats and metallic debris drive two drops.
The breakdown leaves space for long, filtered cathedral reflections and an
unresolved bell motif; the second drop increases distortion and rhythmic density.

**174 BPM · 4/4 · F minor / Phrygian tension · 128 bars · 3:05 including the tail.**

## Play

Open [`blackwater-array.json`](blackwater-array.json) in the editor, select
**Arrange**, return to beat 0 and press **Play**. Enable audio when prompted.
This is a complete saved patch, so opening it replaces the current document.

The song contains fourteen synthesized parts, ten automation lanes, named
pattern banks, mixer buses and shared effects. No samples, plugins, external
MIDI devices or downloads are needed. The individual patterns are also available
in **Live**. The bass tone automation remains part of the arrangement; edit its
curves to change the movement, or disconnect it inside the part to use the
instrument's exposed controls manually.

| Time | Bars | Section |
| --- | --- | --- |
| 0:00 | 1–16 | Drowned signals: slow choir, unstable halo, distant bells and sparse hats |
| 0:22 | 17–24 | Pressure front: bass emerges, half-time drums and an accelerating snare build |
| 0:33 | 25–56 | First breach: full two-step breaks, Reese phrases and FM answers; fills every eight bars |
| 1:17 | 57–72 | Below the array: pads move forward, echoes spread out, then half-time weight returns |
| 1:39 | 73–80 | Airlock: filtered noise and snare acceleration, followed by a gap before the drop |
| 1:50 | 81–112 | Second breach: denser kick/ghost patterns, stronger folding and faster vowel movement |
| 2:34 | 113–128 | The water remembers: bass and drums leave; F/Gb tension hangs over the final pad |
| 2:57 | — | Echo/reverb tail fades completely by 3:05 |

## Sound design and editing

- **Undertow** supplies the mono fundamental, with soft distortion and a 105 Hz
  lowpass. Roots move through F, Db, Gb and C; this layer stays centered.
- **Blackwater** combines oppositely detuned saws, wavefolding and saturation.
  A moving bandpass blends with the distorted signal. Automation changes its
  vowel position, rate, folding and final lowpass across the arrangement.
- **Predator** uses pitch-scaled FM followed by folding, alternating with gaps
  in the Reese phrase. Highpasses on both distorted layers leave room for the sub.
- **Drowned choir** uses twelve voices to overlap five-note chord releases.
  Minor ninths, semitone tension and altered dominant voicings avoid a bright
  resolution. **Unstable halo** adds stereo inharmonic FM, filtered noise and
  independent slow random movement.
- **Distant distress signal** is a decaying FM bell in dark stereo delays.
  Long hall, dotted echoes and a short drum room are shared sends outside voices.
- The kick ducks the bass bus; the drum bus gently ducks the atmosphere.
  Master processing adds light compression, colour, a written fade and a
  **−1.2 dBFS sample-peak ceiling**.

Open a named part in Patch to edit its instrument and signal path. Use its mixer
strip to change level or sends; double-click clips to edit the notes. Bass rate
values are in Hz and use multiples of 174/60: 1.45, 2.9, 4.35, 5.8, 8.7 and 11.6.

## Generate and render

```sh
node scripts/generate-blackwater-array.mjs --render
```

This writes the editable example and these local listening/QA files:

- `out/blackwater-array.wav` — 48 kHz stereo PCM16 with deterministic dither.
- `out/blackwater-array-float.wav` — unconverted native float32 render.
- `out/blackwater-array-render.json` — section peaks/RMS, DC offset, stereo
  measurements and ending level. RMS is not a LUFS measurement.

Set `SQRCTL_NATIVE` to select another native CLI. Omit `--render` to regenerate
only the patch. All randomness comes from deterministic engine state; the patch
and listening copy reproduce from the same engine and factory library.

The render checks finite audio, the master ceiling and a silent final tail.
`node web/scripts/blackwater-browser-test.cjs` checks load, playback in five
sections and save/load in WASM; `SQRCTL_BROWSER` can select an installed Chromium
or Edge executable. The song uses 312 of the engine's 512 graph nodes.
