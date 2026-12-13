# Miami Pressure / B-Boy Voltage

Twelve sample-free, editable SQRCTL instruments: seven Miami bass drums and five
electro bass, vocal and FX voices. Every sound is synthesized by the shared
native/WASM engine. No sample files or external plugins are needed.

## Play the packs

- Open **Presets** and search `miami-pressure` or `bboy-voltage`. Insert a sound,
  connect a keyboard or sequencer to `midi`, and connect `audio` to a mixer channel.
- For file import, use the individual `.preset.json` files in
  [Miami Pressure](preset-packs/miami-pressure/) or
  [B-Boy Voltage](preset-packs/bboy-voltage/). Import one preset file at a time.
- Open [Miami Pressure](miami-pressure.json) or [B-Boy Voltage](bboy-voltage.json)
  as a patch, select **Arrange**, and press Play. Opening a demo replaces the
  current patch; save work first. Both demos contain the complete instrument graphs.
- **Live** exposes the editable eight-bar patterns. Launch lanes together for
  the full groove, or solo channels in the mixer to hear individual sounds.

## Miami Pressure · 7 drums

| Preset | Sound and performance controls |
| --- | --- |
| Subquake 808 | Long 43.65 Hz sine boom, fast pitch dive, separate click and saturation. Boom defaults to 1.65 seconds. Tune, drop and drive shape the weight. |
| Trunk punch | Tighter 52 Hz kick with a 0.36-second body and a sharper attack for busy broken rhythms. |
| Concrete snare | Two pitched skin modes and bright noise wires, with independent short body and longer crack. Tune changes the body; snap changes the wire tail. |
| Block clap | Three noise cracks spaced 11 ms apart, followed by a sandy tail. Spread adjusts flam spacing; tone moves the bandpass. |
| Chrome cowbell | Inharmonic 540/800 Hz pulses, a nasal bandpass, hard initial strike and ringing metal. Tune scales both oscillators together. |
| Razor hat | Six metallic pulse oscillators and white noise, with a tight 65 ms tail. |
| Open circuit hat | The same metallic family with a longer, slightly darker 380 ms tail. |

Drums ignore played pitch and trigger on any MIDI note. Velocity accents the hit.
Use short notes: the one-shot tails continue after note-off. Kicks/snare use two
voices; clap/cowbell/hats use three. Dense retriggers can steal old tails. Open
and closed hats are independent instruments and do not choke one another.

## B-Boy Voltage · 5 voices

| Preset | Sound and performance controls |
| --- | --- |
| Parking lot bass | Mono saw/pulse bite over a sine foundation, resonant filter pluck and drive. Short notes, sixteenth-note rests and octave jumps make it punch. |
| Circuit FM bass | Mono phase-modulated bass: hollow metallic attack, sine weight, velocity-sensitive bite and fast release. |
| Robot command | Two-voice, consonant-like burst and moving vowel formants for short call-and-response phrases. |
| Vowel posse | Four-voice variation with gentler formant motion and more sustain; try root/fifth stabs. |
| Ion zap | One-shot descending laser with phase-feedback edge and a noise spark. Use at the ends of phrases. |

Play the basses around MIDI 28–52 and the robot voices around MIDI 43–67.
Bass voices retrigger, with no portamento. Short gates and rests provide the
syncopation; the presets do not run their own sequencers. The demos supply patterns.
Robot **Mouth** moves the vowel from ee toward ah; **Talk** adds an opening sweep,
**Syllable** changes its duration, and **Consonant air** adds the transient.
These are fake vocoder/formant synths: they do not analyze speech or pronounce words.
Melodic voices respond to ±2-semitone pitch bend; Ion zap uses fixed tuning.

## Demo grooves

**Miami Pressure · trunk test** is eight bars at 132 BPM, centered on F1 with
sub-heavy syncopated kicks, short saw bass answers and clipped robot syllables.
**B-Boy Voltage · concrete cypher** is eight bars at 124 BPM, centered on E1,
with a tighter broken kick, FM bass, vowel fifths and laser fills. Both use nine
editable MIDI lanes, original patterns, velocity accents and extra fills in bars
four and eight. Their arrangements stop after one pass and leave five seconds
for tails. Patterns can loop in Live.

Kick, snare and bass remain centered; light percussion and vocal/FX accents are
slightly panned. A slow-attack compressor retains the front of each hit, followed
by a linked limiter with a −1.5 dBFS sample-peak ceiling. This ceiling belongs to
the demo mix; individual presets remain editable, and extreme control settings
or summed instances can exceed full scale.

## Regenerate and verify

```sh
node scripts/generate-presets.mjs
node scripts/test-factory-presets.mjs --electro --ranges
node scripts/render-electro.mjs
```

Definitions are in `scripts/presets/electro.mjs`; patterns and portable pack
exports are in `scripts/presets/electro-examples.mjs`. Generated factory and
portable JSON files are committed. The render command writes 48 kHz stereo
PCM16 listening copies and peak/RMS reports to `out/miami-pressure.wav` and
`out/bboy-voltage.wav` (plus float originals and JSON reports).

The focused native check validates all twelve packages and performs 178 renders:
defaults, overlapping notes, every exposed control at both endpoints, two full
demos, and short-versus-held drum triggers. Default/overlap renders stay below
full scale; endpoint stress allows up to four times full scale. Short-trigger
and held-trigger drum RMS must match. Browser checks cover insertion/undo and
both demos' WASM output and pattern/clip save-load.
