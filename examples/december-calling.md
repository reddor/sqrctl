# December Calling

**3:56 · 108 BPM · D major · 4/4**

Open [december-calling.json](december-calling.json) in SQRCTL, enable audio
and play from beat zero. **Arrange → Fit track** shows all 104 bars.
Each row in **Live** plays eight bars.

| Time | Arrangement |
| --- | --- |
| 0:00 | Glass telephone plays a descending bell figure. Velvet whistle doubles it an octave below. |
| 0:18 | The December lead answers with a rising F♯–A–D. Backing voices join on the repeat at 0:36. |
| 0:53 | The lead drops an octave for the verse. Pearl piano fills the gaps. |
| 1:29 | The chorus returns, followed by a duet between the bells and the lead at 1:47. |
| 2:04 | The kick and snare drop out for four bars. The piano rolls its chords under the lead. |
| 2:40 | Two final choruses add a moving bass line, high strings and three-part harmonies. |
| 3:16 | The opening bells return. The last phrase slows to a sustained D6/9 chord. |

## Editing the track

The backing cycles through D, Bm7, Em7 and A7, two bars each. Listen for
the shift from D to Dmaj7 and the suspension before A7. **Polar strings**
holds the shared notes across those changes. **Offbeat brass** plays the
shorter chords between the drum hits.

Edit **13 · Glass telephone** for the opening hook and **14 · December**
for the chorus. **05 · Sleigh bells** combines two phase-modulated
oscillators with filtered noise and a softer second strike. All 16 parts
and the three effects returns run in SQRCTL without external assets.

## Rebuild

```sh
node scripts/generate-december-calling.mjs --render
node web/scripts/song-browser-test.cjs december-calling
```

The [score](../scripts/songs/december-calling-score.mjs),
[voices](../scripts/songs/december-calling-voices.mjs) and
[mixer](../scripts/generate-december-calling.mjs) generate the patch.
With the native CLI built, `--render` also writes a float master, a
48 kHz stereo PCM16 WAV and section measurements to `out/`.
