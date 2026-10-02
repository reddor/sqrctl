# MIDI groups and processors

Load [midi-playground.json](../examples/midi-playground.json) in the editor and press Play for a complete example. Open the Chord + arpeggio group to change the chord intervals, direction or octave range. The Chord roots automation is also useful for checking stopped playhead values.

The preset browser's **MIDI** category contains reusable chord, arpeggiator, octave-layer, keyboard-split, CC-to-cutoff and signal-to-MIDI groups. These additional patches demonstrate them with factory instruments and effects. Load a JSON patch using the editor's Open action, enable local audio when using WASM, and press Play; none requires a physical MIDI device.

| Example | What to try |
| --- | --- |
| [MIDI chord and arpeggio](../examples/midi-chord-arp.json) | A sixteen-beat root progression feeds a major-seventh chord, two-octave arpeggio, Velvet keys and stereo echo. Hold extra notes on Live keys; rate is beats per step, gate is a fraction. Open the chord/arpeggiator to edit intervals, direction and octaves. Optionally bind the MIDI output to an external synth. |
| [Keyboard split and expression](../examples/midi-split-expression.json) | Below MIDI note 60 plays Round bass; 60 and above plays PWM strings. CC1 (mod wheel) opens the strings filter from 1800 to 7800 Hz; pitch bend spans ±2 semitones. Use the demo sequence or connect a keyboard to its input. Open the split to change note ranges/channel, or the CC converter to change controller. |
| [Signal-driven notes](../examples/midi-signal-notes.json) | Three looping hold curves supply pitch, gate and velocity to Signal to MIDI, which plays Plucked string through Small room. Edit the curves to change the eight-beat phrase. Gate above 0.5 starts a note; lowering it releases the note. |

Chord/arp and split examples use pattern banks with one arranged pass and a Live slot per sequence. Signal-driven notes loops until Stop. Stop/seek releases generated notes. For a purely live chord/arp performance, clear the root sequence's arrangement clip; keep its MIDI input/output wires for keyboard monitoring. For offline/tiny export, disconnect live MIDI input routes first. Regenerate these examples with `node scripts/generate-presets.mjs`.

Select a group or instrument and use **Add MIDI input** / **Add MIDI output** under Inputs and outputs. The port type is shown beside its name. Inside the group, connect the `group.input` / `group.output` nodes like any MIDI node. Nested groups, fan-out and merged inputs work. Existing ports can change type in Group interface after disconnecting their wires. MIDI ports have no numeric defaults.

Select an instrument and set **Pitch bend range (± semitones)** in Settings. The default is 2 semitones; 0 disables bending, and fractional ranges up to 96 are supported. The patch stores this as `data.pitchBendRange`. Changing the range retunes held notes at their current wheel position, including when re-enabling a range of 0. Each instrument has its own range; the MIDI-to-float pitchbend mode continues to output a normalized -1–1 signal.

The MIDI section of the node library includes these processors:

| Node | Inputs and settings | Behavior |
| --- | --- | --- |
| `midi.note` | Signal `note` (default 60), `gate` (0), `velocity` (100); channel 0–15 | With transport playing, a gate above 0.5 starts a note. A falling gate or zero velocity releases it. Changing pitch while the gate is high releases the old note and starts the new one. Note and velocity are rounded and clamped to 0–127. |
| `midi.to_float` | MIDI `in`; mode, controller number (default CC 1), channel (-1 = all) | Outputs a held signal, including while stopped. CC, velocity and channel pressure are normalized to 0–1; note is 0–127; gate is 0/1; pitchbend is -1–1. Note/velocity use the most recently held note, falling back when it releases. The final pitch stays held; velocity/gate fall to zero when all keys release. |
| `midi.chord` | MIDI `in`; 1–16 distinct semitone intervals, default `0, 4, 7` | Expands each note into a chord, preserving channel and velocity. Include 0 to keep the root, negative intervals for lower harmonies. Out-of-range pitches are dropped. Controllers pass through once. |
| `midi.arpeggiator` | MIDI `in`; signal `rate` (beats per step, default 0.25), `gate` (step fraction, default 0.5); direction and 1–4 octaves | Plays held notes in up, down or up/down order while transport plays. Rate is clamped to 1/64–64 beats; gate to 0.01–1. Sustain pedal retains released keys until pedal-up. Releasing all held notes stops the output. |

MIDI generators belong at root or inside regular groups, outside instrument voices. Connect their output to the instrument's MIDI input. Conversion and chord processing can also be used inside instrument containers with explicit MIDI group ports.

For a basic arpeggio, connect `midi.input → midi.chord → midi.arpeggiator → instrument`. For a custom gate pattern, connect a hold automation or square LFO to `midi.note.gate`; another automation can drive its note number. Connect `midi.to_float.out` through a gain/add pair to scale a CC into a cutoff or other parameter's range.

Generated notes respond to the current control sample on the following audio sample. Graphs containing note generators or arpeggiators render at single-sample granularity for deterministic timing; large audio graphs may use more CPU. Stop, seek, panic, device disconnect and routing changes release generated notes. MIDI runtime state is local and is not saved in the patch; node settings and wiring are saved normally. Unrelated edits preserve MIDI state when the compiled routes and processor specifications remain unchanged.

The native engine, browser WASM engine, binary render plans, presets and [tiny standalone exporter](tiny-export.md) support these nodes. Tiny export bakes generated notes and converter changes for the selected duration. Disconnect live MIDI input routes before exporting; in the playground example, disconnect Live keys from Chord + arpeggio and use the automated root generator.

Run `npm run test:midi-nodes` in `web/` for the browser integration test. Native and WASM behavior suites cover timing, MIDI ownership, transport cleanup, conversion and stopped automation, with zero audio callback allocations.
