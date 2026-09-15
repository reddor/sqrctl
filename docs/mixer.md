# Global mixer

Load `examples/mixer.json` in the web editor and press Play for two grouped instruments,
a Music bus, shared room reverb, and an output limiter. Duplicate the Bass or Lead group
to get an independent instrument/channel pair whose sends still reach the shared room.

Every patch has one permanent `mixer-sum` node (`mixer.sum`) at the root. Its normal
`out` cable initially feeds `master.audio`. Rewire that cable to put ordinary effects
between the mixer and Master. Direct Master connections and additional `audio.output`
nodes remain additive output paths and bypass the mixer controls.

Earlier snapshots gain the sum and its default cable on load. Existing routes are
preserved. Loading a snapshot that already has a sum preserves its wiring, including
an intentionally disconnected output. The sum cannot be created, deleted, moved
inside a group, copied, or included in presets.

## Channels and sends

Place `mixer.channel` and `mixer.sendto` nodes at the root or inside ordinary groups.
They are forbidden inside an instrument, including groups nested inside an instrument.
Connect the instrument's combined audio output to a channel outside its voice hierarchy.

| Node | Signal inputs | Signal outputs | Routing data |
| --- | --- | --- | --- |
| `mixer.channel` | `in`, `gain` (1), `pan` (0), `mute` (0), `solo` (0), configured send amounts (0) | `out`, `pre` | `target`: channel ID, `mixer-sum` (default), or `""`; `sends`: aux ID → tap |
| `mixer.sendto` | `in` (optional extra audio), `gain` (1) | stereo `out` | Shared aux bus, output follows graph cables |
| `mixer.sum` | `in`, `gain` (1), `mute` (0) | `out` | — |

A channel sums its local audio connections and incoming mixer routes before processing.
Its main destination receives the post-fader output exactly once. Selecting another
channel replaces the default route to the sum. An empty target disables the implicit
route; explicit output cables still work. All routes use stable node IDs, never names.

Channels accept mono or stereo audio and produce stereo. Mono uses equal-power panning
with −3 dB per side at center. Stereo uses balance, preserving both channels at center
and attenuating the opposite side as balance moves. Use explicit channel mapping before
the mixer for wider signals. Controls are mono: gain is linear 0–4, pan is −1–1,
mute/solo are 0–1 with a threshold of 0.5. The mixer UI presents gain in dB, from silence
to +12 dB. Double-click a level or pan slider to reset it. Wired controls display
“Linked”; automation uses the same signal/parameter paths as other nodes.

Creating one `mixer.sendto` adds an aux-send knob to every channel. Each knob ranges
from 0 (silent) to 1 (the full channel signal), independently of the channel's main
route. The bus sums these contributions and exposes the stereo result at `out`.
It does not feed Mixer Sum automatically. No per-source sender nodes are created.

Sends default to post-fader. `pre` is after pan/balance and the mute/solo gate, before
gain; `out` also includes gain. Click PRE/POST beside a knob to switch taps. Drag a knob
up/down, hold Shift for fine adjustment, or use the arrow keys. Home resets to zero,
End selects one, and double-click resets to zero. One gesture is one undo step.

The first adjustment configures `data.sends[auxId]` as `"out"` or `"pre"` on the source
channel and a scalar `send:<auxId>` parameter. Subsequent amount changes use the normal
smoothed parameter path. The configured amount also appears as a signal input for
automation. Wired amounts are clamped to 0–1. Configured routes remain dependencies at
zero, so a forbidden feedback route is rejected even when its amount is zero.

Mute closes both taps, including pre-fader sends. Solo enables the selected channels
and their upstream/downstream channel paths through buses, ordinary effects, group ports,
and sends; other source channels remain silent. Muting a source does not reset downstream
effect histories, so existing effect tails can decay. Signal paths that bypass channels
are unaffected by mixer solo. Manual gain/pan changes use the existing parameter smoothing;
mute/solo gates ramp over 3 ms without a topology rebuild.

For a shared effect, create an aux bus called Room, connect `Room.out` through a reverb,
then into a return `mixer.channel` routed to the sum. Adjust the Room knob on each source
channel. The aux bus collects the effects feed; the return channel controls the processed
sound in the mix. Returning that channel to Room would create a cycle and is rejected.

The compiler lowers mixer destinations into dependencies without serializing hidden
cables. Zero-delay cycles through mixer routes or ordinary cables are rejected. The
explicit `feedback` node retains its normal fixed-delay semantics.

## Names, copies, and presets

An unnamed channel displays its nearest named ancestor group, excluding Root. If no
ancestor has a name, it displays a stable short-ID fallback. The inherited label is not
written into `name`, so group renames update it immediately. The group path and node ID
remain available to distinguish duplicates.

Copying a group copies every contained channel and aux bus with new IDs, including send
amounts, taps, and automation wires. References between copied nodes point to the copies;
references to existing external buses stay external. Missing external buses are removed
from copied sends. Deleting a bus clears its send amounts and control wires atomically;
undo restores them. Deleting a main destination leaves its source channels unassigned.

Presets remap internal mixer targets on capture and insertion. Their channels can target
the destination patch's sum. Other external destinations are left unassigned with a
capture warning. Presets containing mixer nodes require an outside-instrument context.

## Mixer panel and meters

The resizable panel above the graph uses compact 88-pixel strips with flat neutral
surfaces, vertical faders, and adjacent stereo meters. Sticky headers keep channel names
visible while scrolling. Aux knobs sit between the header and each channel's regular
controls; aux and Main strips reserve the same space so every strip has the same height.
The minimum and initial height fit just the header and regular controls, and the
panel starts scrolled to the bottom. Scroll up or drag its bottom edge down to reveal
the knobs. Expansion stops when the complete strip is visible, with no extra empty space.
All strips scroll vertically together; resizing preserves the view's distance
from the bottom, and meter updates leave the scroll position alone.

Channels sit on the left, aux buses on the right, and Mixer Sum at the far right. A
flexible gap separates channels from aux buses while space allows. When it runs out,
the gap disappears and the panel scrolls horizontally, with Mixer Sum staying visible.
The top bar's Mixer button shows or hides the panel. Create channels and aux buses
from the node palette. The panel shows all channels regardless of the open graph group. Click a channel name to
reveal its node, and use the arrow buttons to reorder strips. Strip order is saved in
node editor metadata independently of graph positions. Starter instruments include a
channel connected to their audio output.

The main meters measure channel output after all controls. Each side shows RMS, sample
peak, and a 1.2-second peak hold. Clipping latches until clicked; an input-activity light
continues to indicate incoming audio while muted. RMS measures energy, not the arithmetic
mean of waveform samples. It is accumulated at full sample rate in 50 ms windows; peaks
also capture every sample. Clipping indicates samples reaching or exceeding 0 dBFS and
does not limit the signal or provide true-peak measurement.

`monitor.read` accepts compiled channel probe IDs in the existing `edges` array:
`@mixer <nodeId>/in` and `@mixer <nodeId>/out`, including aux buses. Readings add `peaks` and `rmsChannels`
(left/right arrays), plus a cumulative `clips` count for the current capture binding.
The existing aggregate `peak`/`rms` values remain available. Capture rebinding resets
counters; meters are transient telemetry and never enter the document or undo history.
Visible graph probes and mixer probes share one frontend polling request and the existing
256-probe capture limit. Hiding the mixer releases its probes. A control-only
server reports metering unavailable unless a browser follower is rendering locally.

The internal native/WASM render-plan ABI is now version 8. Rebuild both the control
module and AudioWorklet module together.

## Validation

- `sqrctl_tests`: routing, sum migration/protection, pan/balance, live mute/solo and
  pre-fader sends, stereo RMS/peaks/clipping, atomic rejection, deletion, and presets.
- `cd web; npm test`: naming, duplication/reference remapping, context restrictions,
  and aux-send controls, alongside the editor regression suite.
- `cd web; npm run test:mixer`: real WASM AudioWorklet and browser UI integration.
  Pass the native server executable to `scripts/mixer-browser-test.cjs` to run the same
  checks against native audio. The fixture silences the final output after the mixer.
