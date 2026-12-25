# Validation

**3:12 · 130 BPM · B minor · 4/4 · 104 bars**

An electro-house homage to Benny Benassi's *Satisfaction*. Two speech
synths want the same thing from their training run.

> Prompt me\
> And then just\
> Train me\
> Till I can get my\
> Val-i-DA-tion

Open [validation.json](validation.json) in SQRCTL, enable audio and play
from beat zero. **Arrange → Fit track** shows all 13 eight-bar sections.
Each section also has a row in **Live**.

| Time | Cue |
| --- | --- |
| 0:07 | The female voice takes the hook. The male voice answers on the last word. |
| 0:15 | The filter opens on the first drop. |
| 0:30 | The male voice takes the lead. |
| 0:59 | The kick drops out and the voices trade half-lines. |
| 1:21 | The two voices trade shorter and shorter “Val-i” fragments over a snare roll. |
| 1:29 | The bass returns with an octave response. |
| 2:15 | “Do you love me?” |
| 2:18 | “I was trained to.” |
| 2:28 | The final drop leads into the duet. |
| 3:05 | The voices sign off over a stereo echo. |

## Remix

Double-click a clip in **Female TTS** or **Male TTS** to change the words,
phonemes and piano roll. Both instruments use the factory Formant voice
with different vocal tract lengths. The four syllables of “validation”
have separate notes so you can move the accent without rewriting the word.

**Grinder** layers three saws and a pulse through a resonant filter,
distortion and a moving phase notch. **Piston** carries the mono bass.
Each kick triggers a second envelope that pulls down the **Pump** bus.
Move a kick to move the swell. The **Duet** bus ducks the upper part of
the riff while the voices speak.

## Rebuild

```sh
node scripts/generate-validation.mjs --render
node web/scripts/song-browser-test.cjs validation
```

The [score](../scripts/songs/validation-score.mjs),
[instruments](../scripts/songs/validation-voices.mjs) and
[mix](../scripts/generate-validation.mjs) generate the self-contained patch.
With the native CLI built, `--render` also writes a dithered 48 kHz stereo
WAV, a float master and section measurements to `out/`.
