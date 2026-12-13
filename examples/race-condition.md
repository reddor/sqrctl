# Race Condition

**3:16 · 120 BPM · D minor · 96 bars plus a four-second tail**

Two clocks race toward the same downbeat. Thread A accents groups of three
sixteenths, and Thread B picks out the spaces between them. The five-note call
**D–E♭–A–C♯–D** moves from a struck glass key to a bowed synth an octave above
its first appearance on the lead.

Open [race-condition.json](race-condition.json) in SQRCTL, enable audio,
select **Arrange**, return to beat zero and press **Play**. **Fit track** shows
the whole score. Save any existing work before opening the file, since the
editor replaces the current patch and autosave.

| Time | Bars | Cue |
| --- | --- | --- |
| 0:00 | 1–8 | Cold boot. The glass key calls over a low impact and the sound of fans. |
| 0:16 | 9–16 | Two clocks. The two plucked voices find their pulse. |
| 0:32 | 17–24 | Trace. Half-time drums and a distorted bass join the chase. |
| 0:48 | 25–40 | Countermove and Closing doors. Brass answers the lead, the backbeat doubles, and the tape slows to a stop. |
| 1:20 | 41–48 | Through the glass. The call returns in sparse, rolled chords. |
| 1:36 | 49–56 | Second key. The low lead returns over a descending bass. |
| 1:52 | 57–64 | No time left. The drum roll accelerates, then the mix cuts to a Morse transmission. |
| 2:08 | 65–88 | Race condition, Override and Deadlock. The lead climbs an octave. Strings and drums tighten around it until the second blackout. |
| 2:56 | 89–96 | One reply. A final unison hit gives way to the glass key. |

## Inside the patch

All 20 voices are synthesized in the graph. The 12 rows in **Live** follow the
scenes in **Arrange**. Open a numbered group in **Patch** to find its sequencer,
instrument and mixer strip. Double-click the instrument to edit the voice.

- **Glass key** uses phase modulation and two slightly detuned upper partials.
  **Cipher** uses a custom three-frame harmonic bank, an attack bend and delayed vibrato.
- **Piston** ducks the low end and ensemble at different rates. The three shared
  sends provide a long hall, a stereo echo at three and five sixteenths, and a
  short percussion room.
- **Scene levels** controls the instrumental buses and effects returns. The
  direct signal from **Packets** stays audible through the first total cut at
  2:07, spelling **RUN** (`.-. ..- -.`).
- **Packet loss** replays slices of the live stereo mix with three delay taps.
  Edit the **Replay** lanes to move the stutters or the **Clock** lanes to
  change the two pitch falls. All paths pass through the master limiter.

## Render and test

```sh
node scripts/generate-race-condition.mjs --render
node web/scripts/song-browser-test.cjs race-condition
```

The [generator](../scripts/generate-race-condition.mjs) combines the
[score](../scripts/songs/race-condition-score.mjs) and
[voice graphs](../scripts/songs/race-condition-voices.mjs). Omit `--render` to
regenerate only the patch. The native renderer writes the 48 kHz stereo
listening copy to `out/race-condition.wav`, the float master to
`out/race-condition-float.wav` and section measurements to
`out/race-condition-render.json`. Set `SQRCTL_NATIVE` or `SQRCTL_BROWSER` to
select a different native executable or Chromium browser.
