# MIDI groups and processors

## Hardware controllers (AKAI MPK mini IV and generic MIDI)

Controller integration runs in the web editor, using Web MIDI on the browser's
computer. It works with both local WASM and remote WebSocket engines through the
existing MIDI, transport, recording and parameter APIs. Use HTTPS or localhost
in a browser supporting Web MIDI, and allow access when prompted.

1. Connect the MPK mini IV over USB. Click the toolbar keyboard button to enable
   its performance input, then select a `midi.input` node or sequencer as the
   musical destination. Velocity, pads, sustain, modulation, pitch bend and
   pressure travel through the existing MIDI route.
2. Open **MIDI controller settings** with the arrow next to the keyboard button.
   The **AKAI MPK mini IV** profile is detected from its port name. Choose
   **MPK mini IV MIDI Port** as the keyboard input and **Software Control Port**
   as the separate control input, or **DAW Port** when using the DAW preset.
   The Plugin and DIN ports are not keyboard inputs. If Windows exposes numbered
   `MIDIIN` names, select the ports manually here; Akai's MIDI driver supplies
   descriptive names.
3. Click **Learn** beside Play / Stop, Record, Undo, Redo, Stop or Panic, then
   press the hardware button to assign. Learning does not execute the action.
   Releases are consumed without triggering it twice. A physical control can
   have one assignment; learning it again moves the assignment.
4. For knobs, use an MPK User Preset with **Abs** knob mode and learn each knob.
   Close settings and select an instrument, group or other node. Knobs 1–8 edit
   its first eight signal parameters (excluding the audio `in` port), following
   slider ranges, scales and steps. Wired parameters retain their slot but are
   skipped. Linked stereo values preserve their offset. Settings shows the
   current parameter names. Relative modes are also available when the hardware
   sends those encodings; the option labels show increment/decrement values.

Mappings and profile choices are stored locally per pair of input IDs. Reopen
the same inputs after a reload or disconnect to restore them. Device selection
is explicit, so controllers do not start editing a patch automatically on plug-in.
Browser privacy settings or changed device IDs can require learning again.
Starting learning releases held notes; closing settings cancels unfinished learning. A separate control input never
sends musical notes; unmapped messages on the keyboard input still reach its
musical destination. Release a port's node binding before choosing it for the
keyboard or controller. Disconnecting the keyboard releases held notes and
closes its control input too.

The profile deliberately uses MIDI Learn instead of assuming transport note/CC
numbers across firmware and presets. Hardware display/LED feedback, SysEx setup,
shift-modifier combinations and outgoing MIDI clock are not implemented. Keep
the MPK arpeggiator on its internal clock. Native server MIDI node bindings remain
available, but controller mappings need devices accessible to the browser.
Port roles and hardware setup are described in the
[Akai MPK mini IV user guide](https://cdn.inmusicbrands.com/akai/mpk-mini-4/guides/MPK%20mini%20IV%20-%20User%20Guide%20-%20v1.2.pdf).

To add another model, add a `ControllerProfile` in
[`web/src/core/controllers.ts`](../web/src/core/controllers.ts) with a stable ID,
name matcher, port roles and setup guidance. Unknown devices use the generic
profile and the same MIDI Learn flow. Message matching includes port role,
channel, message kind and controller/note number. The registry and mapping
helpers are independent of browser access and engine code; parameter resolution
lives in `web/src/editor/controllerParameters.ts`. No vendor-specific changes to
the C++ engine or protocol are needed.

Run `npm run test:controllers` in `web/` for the editor/WASM integration test with
simulated MPK ports; `test/controllers.test.ts` and `test/midi.test.ts` cover mapping
validation, relative encodings, port ownership and cleanup. These tests do not
replace checking the connected hardware's actual preset and MIDI messages.

## MIDI processors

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
