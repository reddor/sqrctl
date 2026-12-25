# False Memory

Sixteen FM synths for a decade remembered through the glow of a phone screen.
The electric piano is too shiny, the shopping mall has its own cathedral,
and the bass makes the skyline breathe.

## Play

Search **Presets** for `dx7` or `false-memory` in SQRCTL. Connect your keyboard or
sequencer to `midi` and route `audio` to a mixer channel. To load a separate
copy, choose **Presets → Import** and select an individual
[`.preset.json` file](preset-packs/false-memory/).

The patches use SQRCTL's native phase modulation with six sine operators, six
independent envelopes and feedback on operator 6. The DX7 inspired the sound.
The files use SQRCTL's preset format and cannot be loaded as hardware SysEx.

## Listen

In the downloadable ZIP, extract the whole folder and open `Listen.html`.
Tap a sound for a solo phrase. **Soft** and **Hard** play the same note at
MIDI velocities 48 and 116, matched in level to make the tone change easier
to hear. These are recordings of the synth. Open a preset in SQRCTL to play it.

Try **Liquid Crystal EP** first. The three pairs of operators give you a
warm fundamental, a detuned second body and a brief glassy ring. Compare Soft
and Hard, then try **Rental Car EP** for a wobblier take on the same instrument.

| Bank | Preset | Playing tip |
| --- | --- | --- |
| A1 | Liquid Crystal EP | Roll a major ninth slowly. Dig into the last note to bring out the nearly 14:1 tine modulator. |
| A2 | Rental Car EP | Hold a low chord and turn up Tape drift. Hammer sets the metallic knock. |
| A3 | Read Receipt | Let the upper octave creep in after the initial strike. Leave room for the stereo repeats. |
| A4 | Infinite Lobby | Hold the top note across chords. Twelfth works like an organ drawbar. |
| B1 | Ghost Login | Play one high note and listen for the two rings beating after the chime. |
| B2 | Pool Tiles | Alternate gentle and hard hits. Ceramic rim adds the woody upper partial. |
| B3 | Fiber Optic | Send it short, syncopated notes. At 100 BPM the repeats answer a sixteenth and a dotted eighth later. |
| B4 | Origami Harp | Roll open chords from the bottom up. Pick brings out the metallic attack. |
| C1 | Carbon Bass | Alternate a muted E1 with a hard E2. Turn up Fret for more clink. |
| C2 | Tunnel Vision | Hold one low root and slowly increase FM index. Sub floor controls the centered sine underneath. |
| C3 | Fire Escape | Hold a high note until the vibrato arrives. The bend wheel spans five semitones each way. |
| C4 | Chrome Rush | Stab a triad on the offbeat, then lean into one sustained high note. |
| D1 | Pastel Rain | Hold a fifth and a ninth. Rain controls the bell above the swelling pad. |
| D2 | Scanline Choir | Give a low triad two bars to open up. Vowel brings out the third harmonic. |
| D3 | Sunset.exe | Start the transport and hold a chord. Beat pump follows each quarter note. Turn it down for full level when stopped. |
| D4 | Last Train Home | Play just two notes above C3. A low octave fills in while the metallic halo rises. |

## Edit

**FM index** scales the depth of all modulators together. **Touch sensitivity**
sets how much velocity changes that depth. Set Touch to zero to keep the same
modulation depth across playing strengths. **Op 6 feedback** adds upper
harmonics. Try small changes, particularly in the high register.

Open the group and its instrument to edit each operator. A carrier goes to
the mix. A modulator feeds the phase input of one or more operators. The
numbered Ratio controls multiply the played frequency. Two values give
independent left and right tunings. The rack outside the instrument processes
the entire chord, so its trails keep playing between notes.

## Wish You Were Here in 2086

Save your current patch, then open [false-memory.json](false-memory.json) as
a song. Press **Play** in **Arrange** or launch a section in **Live**.
The first sixteen mixer strips follow the order above. Four existing drums
provide the backing on strips 17–20.

| Time | Scene |
| --- | --- |
| 0:00 | Login · wide piano, a boot chime and a harp |
| 0:10 | Food court · slap bass, organ, digital keys and marimba |
| 0:19 | Night bus · detuned bass, a pumping pad and a sequenced pluck |
| 0:29 | Skyline · choir, brass and a high whistle |
| 0:38 | Sign out · the piano comes back on warped tape |

The 18-bar demo runs at 100 BPM. It was mixed at 48 kHz. At higher engine
sample rates, the combined delays can exceed the engine's 32 MiB DSP budget.
