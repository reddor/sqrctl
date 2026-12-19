# Small Change

**2:57 · 144 BPM · F♯ minor · 4/4 · 104 bars plus an eight-beat tail**

A coin spins on a table. Its last few impacts fall in pitch until the whole
room seems to move. The rhythm passes to a clay drum, a plucked wire and a
pair of bass voices before the coin lands back on the table.

Open [small-change.json](small-change.json), enable audio and play from beat
zero. Choose **Arrange → Fit track** to see the whole score. Each row in
**Live** contains eight bars of note patterns. Play the arrangement to hear
the full sequence of pitch bends, changes of room size and cuts.

| Time | Section | Listen for |
| --- | --- | --- |
| 0:00 | Heads | The coin speeds up as its echo slows down. The kick lands on the next bar. |
| 0:13 | Through the floor | A suspended chord opens out, followed by a gap and a second bass entrance. |
| 0:27 | On edge | A hollow drum and a plucked wire take over the rhythm. |
| 0:40 | Weight shift | Short vowel sounds trade places with a low brass scoop. |
| 0:53 | Caught in the teeth | A delay repeats fragments of the playing mix. The last bar winds down. |
| 1:07 | Free dive | The drum kit drops out. A glassy voice bends into tune above the wire. |
| 1:20 | Magnetic north | The wire picks out groups of three, three and two eighth notes. |
| 1:33 | Falling up | Drum strokes get closer together. Five isolated taps set up the drop. |
| 1:47 | Counterweight | The two bass voices exchange parts halfway through the phrase. |
| 2:00 | The chase | The snare moves to beats two and four while the tempo stays at 144. |
| 2:13 | Suspended | The tapping accelerates, then slows before the next downbeat. |
| 2:27 | Last throw | The opening bass rhythm returns under wider chords. |
| 2:40 | Tails | The drums recede and the opening spin returns dry. |

## Inside the patch

All 15 instruments and the effects run inside SQRCTL without samples or
plugins. Open **Spinning coin** in Patch to find the short noise burst,
modal resonator and wooden knock. In Arrange, flatten **Coin · stretch** to
hear the echo without the falling pitch. **Coin · distance** controls the
balance between the close strike and the moving echo.

**Gravity** carries the mono sub. **Talking steel** and **Buckled brass**
share the space above it. The kick ducks their bus as well as the reflections.
**Skip and catch** reads short fragments of the stereo mix from five delay
taps. The **Skip** lanes choose the taps, and **Flywheel · drag** slows the
mix before Free dive and Suspended.

## Rebuild

```sh
node scripts/generate-small-change.mjs --render
node web/scripts/song-browser-test.cjs small-change
```

The [score](../scripts/songs/small-change-score.mjs),
[voices](../scripts/songs/small-change-voices.mjs) and
[mix](../scripts/generate-small-change.mjs) generate the editable patch.
With the native CLI built, `--render` writes `out/small-change-full.wav`
at 48 kHz stereo with 16-bit dither, a float master and a section report.
The full render uses a separate filename so the original sketch stays intact.
