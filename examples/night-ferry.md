# Night Ferry

**3:48 · 120 BPM · F♯ minor · 4/4**

Open [night-ferry.json](night-ferry.json) in SQRCTL, enable audio and play
from beat zero. **Arrange → Fit track** shows the full 112 bars and four
seconds of decay. Each eight-bar section has a row in **Live**.

| Time | Arrangement |
| --- | --- |
| 0:00 | The electric piano plays E–C♯–B–C♯ over a low brass swell. A filtered kick enters at 0:08. |
| 0:16 | A syncopated bass line takes over. The chord stabs open up as the hats and shaker join. |
| 0:48 | The arpeggio switches from groups of three, three and two to sixteenths. |
| 1:04 | The lead takes the piano phrase up an octave. Short vowel sounds answer it. |
| 1:36 | The lead drops out for eight bars of bass, arpeggio and percussion. |
| 1:52 | The piano returns over Dmaj9. Strings and brass swell into a snare roll and a brief cut. |
| 2:24 | The bass comes back with octave jumps. Four bars pass before the strings return. |
| 2:40 | The full hook returns. At 2:56 the harmony changes under it and the lead climbs to A5. |
| 3:12 | The stabs and piano take over. The drums drop away at 3:36, leaving a final F♯m9. |

## Inside the patch

All 18 parts are synthesized in SQRCTL. **Keel** drives four sidechain
compressors. **Bass** recovers quickly for the offbeats, while **Tide**
holds back the strings and hall for longer. The **Dotted echo** send uses a
dotted eighth on the left and a straight eighth on the right.

To change the hook, edit **Pool lights** for the piano or **Night ferry**
for the lead. **Vapour** uses two moving bandpass filters to shape a saw
wave and noise into vowels. The voice needs no samples.

## Rebuild

```sh
node scripts/generate-night-ferry.mjs --render
node web/scripts/song-browser-test.cjs night-ferry
```

The [score](../scripts/songs/night-ferry-score.mjs),
[instruments](../scripts/songs/night-ferry-voices.mjs) and
[mix](../scripts/generate-night-ferry.mjs) generate the editable patch.
With the native CLI built, `--render` also writes a 48 kHz stereo float
master, a dithered PCM16 WAV and section measurements to `out/`.
