# Afterimage

An original, fully synthesized instrumental synthwave demo for SQRCTL: warm,
slightly detuned ninth chords, a rounded pulse/sine bass, dusty electronic drums,
and an original melody with stereo echoes. The nostalgic atmosphere takes its
cue from HOME's *Resonance*; the notes and arrangement are new.

**100 BPM · 4/4 · C# minor / E major · 64 bars · 2:38 including the tail.**

## Play and edit

Use **Open** in the editor to load [`afterimage.json`](afterimage.json), select
**Arrange**, return to beat 0, and press **Play**. Enable audio if prompted.
Opening this snapshot replaces the current patch, so save your work first.

Every part has its own named pattern bank, instrument group and mixer channel.
Double-click an arrangement clip to edit its notes; open a part in Patch to
inspect its synth. The ten instruments, four automation lanes, effects and
mix are editable. No samples, plugins, downloads or external assets are needed.
Live contains the individual musical patterns; Arrange plays the complete song.

| Time | Bars | Section |
| --- | --- | --- |
| 0:00 | 1–8 | Through the haze — soft chords and pad, then scattered arpeggios and hats |
| 0:19 | 9–16 | Night drive — bass, half-time kick pattern, and a hint of the theme |
| 0:38 | 17–32 | Afterimage — full groove, lead melody, arpeggios and high accents |
| 1:17 | 33–40 | Under the surface — drums fall away; filters and a snare build lead back in |
| 1:36 | 41–56 | The last lights — full return, with a melodic variation in the final eight bars |
| 2:14 | 57–64 | Dissolve — layers leave, resolving to C#m9 |
| 2:34 | — | Reverb and echo tail |

The main eight-bar harmony is **Amaj9 → C#m9 → Emaj9 → B6(add9)**, with two
bars per chord. Short clips keep their position within that harmonic cycle.
Drums use velocity accents, slightly late offbeats, ghost notes and transition
fills. A kick-driven compressor gently ducks the synth bus. Hall and echo are
shared mixer sends; the master has light compression, subtle saturation, a
written fade and a −1 dBFS sample-peak limiter.

## Regenerate and render

From the repository root, using Node and a built native host:

```sh
node scripts/generate-afterimage.mjs --render
```

This regenerates the editable snapshot and writes:

- `out/afterimage.wav` — 48 kHz stereo PCM16 listening copy, with deterministic dither.
- `out/afterimage-float.wav` — the engine's unconverted float32 render.
- `out/afterimage-render.json` — duration, peak/RMS, DC offset and section levels.

The render checks every sample for non-finite values and clipping before
creating the listening copy. Omit `--render` to regenerate only the JSON. Set
`SQRCTL_NATIVE` to use a native host at a different path. Generated audio stays
in the ignored `out` directory.

To render directly without the generator:

```powershell
.\build\native\sqrctl.exe --patch examples/afterimage.json --render out/afterimage-float.wav --seconds 158.4
```
