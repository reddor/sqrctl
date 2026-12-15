# Someone Else Is Here

**3:20 · 108 BPM · E minor · 88 bars and an eight-beat tail**

An empty office. A second cursor appears on the screen. The elevator starts
moving.

Open [someone-else-is-here.json](someone-else-is-here.json) in SQRCTL, enable
audio and press **Play** from beat zero. Save your current work before opening
the file. **Arrange → Fit track** shows all twelve cues. Each cue has its own
row in **Live**.

| Time | Cue |
| --- | --- |
| 0:00 | An exposed seven-step figure starts over fluorescent hum. Its accents move through the bar. |
| 0:20 | A second voice answers in groups of five. The low E holds while the harmony shifts above it. |
| 0:40 | A door closes in the distance. The first figure doubles to sixteenths. |
| 0:53 | The first 64 quarter-note kicks start behind a low-pass filter. The noise grows brighter as the filter opens. |
| 1:29 | The pulse vanishes. The piano picks out B–C–G–F♯, the contour first heard in the low bowed line. |
| 1:44 | The arpeggio turns backward. A sliding cable tone climbs toward a short gap. |
| 2:00 | The second run of 104 kicks begins with the full noise layer. |
| 2:18 | The bass disappears for eight beats. The noise and kick continue. |
| 2:27 | The bowed line returns an octave higher. The harmony contracts to one change per bar at 2:44. |
| 2:58 | The office is quiet again. An F natural hangs over the last E. |

## Inside the patch

All 16 instruments are synthesized in SQRCTL. The arpeggios use **Anglepoise**
and **Second cursor**. Edit their notes in Arrange or open the groups in Patch
to change the oscillators and envelopes.

Three sounds make up the beat. **Footfall** provides the low impact.
**Contact print** adds a brief, saturated noise attack. **Steam pipe** plays
long, overlapping notes of pink and white noise through a moving bandpass.
The kick ducks the **Whiteout** bus, letting that noise surge back between
hits. Change the compressor release there to alter the pulse. **Picture cuts**
controls the overall dynamics, including the two abrupt changes of scene.

## Regenerate and verify

```sh
node scripts/generate-someone-else-is-here.mjs --render
node web/scripts/song-browser-test.cjs someone-else-is-here
```

The [score](../scripts/songs/someone-else-is-here-score.mjs) and
[instruments](../scripts/songs/someone-else-is-here-voices.mjs) are separate
from the [mix and routing](../scripts/generate-someone-else-is-here.mjs).
Omit `--render` to regenerate just the editable patch. With the native CLI
built, rendering writes a 48 kHz stereo WAV, a float master and a section
report under `out/` using the same filename stem.
