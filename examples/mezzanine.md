# Mezzanine

Sunny, intentionally uneventful elevator bossa: a soft flute-like melody, nylon-style chord plucks, warm electric piano, root/fifth bass and polite percussion. The tune repeats, the harmony smiles, and nothing especially urgent happens.

**112 BPM · C major · 4/4 · 72 bars · 2:39 including the tail.**

## Listen and edit

- Listen to `out/mezzanine.wav`, a stereo 48 kHz / 16-bit PCM render.
- Open [mezzanine.json](mezzanine.json) in the editor, choose **Arrange**, return to the beginning and press **Play**.
- All eight MIDI lanes and two automation lanes are editable. The pattern banks are also available in **Live**.

The eight parts are a synthesized flute, a plucked-string guitar approximation, Amber suitcase electric piano, rounded bass, felt kick, wood clicks, shaker and a quiet hand drum. Every sound is synthesized; there are no samples or external assets.

The guitar and wood clicks use a repeating two-bar syncopation. Bass and soft kick sit on beats one and three, with straight eighth-note shaker. Major-sixth and ninth voicings, familiar ii–V turns and restrained playing keep the mood light. The piano has subdued bark, a little chorus and a short room. Small shared reverbs, gentle master compression and subtle saturation finish the mix.

| Bars | Time | Section |
| --- | --- | --- |
| 1–4 | 0:00 | Welcome to the lobby: accompaniment establishes the pulse |
| 5–20 | 0:09 | A: Please enjoy your stay |
| 21–36 | 0:43 | A: Still enjoying your stay |
| 37–52 | 1:17 | B: A small change of scenery, beginning on Fmaj9 |
| 53–68 | 1:51 | A: Back to the familiar |
| 69–72 | 2:26 | Have a pleasant day: resolve to C6/9 |

There are no solos or big builds. The percussion stops for the final chord, followed by a short room tail and fade to silence.

## Regenerate

```sh
node scripts/generate-mezzanine.mjs --render
node web/scripts/song-browser-test.cjs mezzanine
```

The generator reads the factory library and writes the complete patch. Rendering uses `build/native/sqrctl[.exe]` (override with `SQRCTL_NATIVE`), producing the float master, a dithered listening WAV and `out/mezzanine-render.json`. The report measures each section and checks finite audio, the −1.2 dBFS sample-peak ceiling and a silent ending.

The browser check plays all six sections in WASM and verifies that notes, velocities, automation and arrangement clips survive save/load. Set `SQRCTL_BROWSER` to an installed Chromium/Edge executable if needed.
