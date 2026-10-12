# Amber Hour

An original 64-bar soul/jazz instrumental at **88 BPM**, lasting **3:03** including the room tail. The electric piano stays in front: soft rolled voicings, a lightly swung pocket, an open bridge, and a harder-played solo. All sounds are synthesized inside SQRCTL; no samples or external assets are needed.

## Listen and play

- Rendered audio: `out/amber-hour.wav` — stereo, 48 kHz, 16-bit PCM with deterministic TPDF dither.
- Open [amber-hour.json](amber-hour.json) in the editor, choose **Arrange**, return to the start and press **Play**.
- For the instrument alone, insert **Amber suitcase** from **Presets → Instruments**, or import [amber-suitcase.preset.json](amber-suitcase.preset.json) through the preset browser. Connect a MIDI input/sequencer to `midi`, and `audio` to a mixer channel.
- Select either piano sequencer in the song to play it from the onscreen keyboard or the assigned MIDI keyboard. Velocity changes the sound as well as the level; CC64 sustain is supported by the instrument engine.

The song has eight MIDI lanes, seven mixer parts, and six automation lanes. Both piano lanes feed the same instrument and shared effects. The bass, kick, snare, hats, ghost taps and quiet pad support it. The opening and final four bars expose the piano without drums or bass.

| Bars | Time | Section |
| --- | --- | --- |
| 1–8 | 0:00 | Piano in the room: soft chords and fragments of the theme |
| 9–24 | 0:22 | The full theme, fingered bass and 58% swung eighths |
| 25–32 | 1:05 | A half-time bridge, wider tremolo and a larger room |
| 33–48 | 1:27 | Upper-register solo and a lower answering phrase, with more drive |
| 49–56 | 2:11 | Return of the theme |
| 57–64 | 2:33 | Coda; rhythm section leaves halfway through |
| Tail | 2:55 | The final Dm6/9 and room fade into silence |

The main harmony is Dm9 → G13 → Cmaj9 → Fmaj9 → Bm7b5 → E7b9 → Am9 → A7alt. Inner voicings leave space for the bass; note timing, rolls, accents and ghost notes are written into the patterns. No runtime randomness changes the performance.

## The electric piano

**Amber tines** is the dry, 24-voice instrument. A velocity-sensitive FM tone bar sits over a clean fundamental. A separate, slightly inharmonic tine decays faster, becoming more prominent on hard strikes. Quiet filtered hammer and damper noises add articulation. Squared envelopes shape the decay; note-off damps the body independently of the shared room tail. This is a Rhodes-inspired synthesized sound.

**Suitcase studio** is also available as a separate effect. It runs once after the voice sum:

1. Rumble filtering and an asymmetric preamp, with drive-linked output compensation.
2. DC removal, a cabinet lowpass, and gentle linked compression.
3. Opposite-phase left/right suitcase tremolo.
4. Slow stereo chorus with independent modulation rates.
5. A damped room with bass filtered from the wet input.

**Amber suitcase** combines both in a ready-to-play group. Open it to edit either component. Its controls all include explicit minimum/maximum values and suitable slider scales.

| Control | Default | Effect |
| --- | --- | --- |
| Bark | 1.55 | Hard-strike FM bite; soft playing stays round |
| Bell | 0.8 | Metallic tine level |
| Decay | 5.2 s | Tone-bar decay while held |
| Release | 0.19 s | Damping after key/pedal release |
| Mechanics | 0.35 | Subtle hammer and damper articulation |
| Drive | 6 dB | Preamp colour, with linked level compensation |
| Tone | 5200 Hz | Cabinet lowpass cutoff |
| Rate | 4.4 Hz | Tremolo speed |
| Tremolo | 0.32 | Stereo amplitude movement |
| Chorus | 0.20 | Detuned stereo delay blend |
| Room time | 1.4 s | Room decay |
| Room | 0.17 | Room blend |
| Level | 1 | Output gain |

The song automates drive, cabinet tone, tremolo and room. A fifth lane opens the background pad in the bridge; the sixth fades the master. The mix uses gentle compression, subtle saturation and a −1.2 dBFS sample-peak limiter, preserving the piano's attack.

## Regenerate and verify

```sh
node scripts/generate-presets.mjs
node scripts/generate-amber-hour.mjs --render
node scripts/test-factory-presets.mjs --ranges
node web/scripts/song-browser-test.cjs amber-hour
```

The renderer uses `build/native/sqrctl[.exe]`; override with `SQRCTL_NATIVE`. The browser check uses Playwright; set `SQRCTL_BROWSER` to an installed Chromium/Edge executable when needed.

The generator writes the full patch and the standalone suitcase preset. Rendering additionally writes the float master, listening WAV and `out/amber-hour-render.json`, containing whole-song and per-section peak/RMS measurements, stereo measurements and tail verification. The current render peaks at **−1.42 dBFS**, averages **−16.74 dBFS RMS**, and has a silent final 100 ms. RMS is an amplitude measurement, not integrated LUFS.

Factory checks include eight-note fortissimo chords and both endpoints of every exposed control. The song browser check plays all six sections in WASM and verifies that notes, velocities, automation and clips survive saving and reopening.
