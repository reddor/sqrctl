# OSC control

OSC is useful for tablet control surfaces, performance controllers and other
music software that sends named, high-resolution controls. SQRCTL implements
an opt-in OSC UDP control endpoint and an **`osc.output` graph node** in both
native hosts. Incoming OSC edits existing parameters and transport; output nodes
send signals from the patch to other software. There is no OSC input node.

The listener belongs in the native hosts: ordinary web pages cannot bind a UDP
port. Browser direct sockets require a different deployment model, such as
[Isolated Web Apps](https://developer.chrome.com/docs/iwa/direct-sockets).
An editor connected to a native server already receives its OSC parameter edits
through the normal WebSocket subscriptions. A standalone browser/WASM instance
does not receive OSC.

## OSC Output node

Add **osc.output** from the editor's **OSC** category. Connect an LFO, automation
or another signal to **value**. Each channel becomes one OSC argument (up to 32).
Select the node to configure a numeric destination IPv4 address, UDP port, exact
OSC address, argument format, send mode and update rate. Click **Apply OSC settings**.
New nodes start disabled with `127.0.0.1:9001`, `/value`, float arguments and 60 Hz.
Enable the output once the destination is configured.
For unconnected values, choose 1–32 arguments in **Parameters** and edit each
argument independently. A connected signal supplies its own channel count.

- **Continuous:** sample at 1–240 Hz (default 60) and send the most recent values.
  A delayed control loop coalesces pending values for each node; it does not replay
  a burst of old continuous samples. Effective delivery is limited by the host's
  control-loop frequency. Static values are resent at that rate.
- **On rising trigger:** connect a mono signal to **trigger**. Every transition
  from zero/negative/non-finite to a finite positive value captures the value
  channels at that sample. Even a one-sample pulse is captured. Holding the trigger
  high does not repeat the message. Trigger events use a separate bounded queue.
- **Arguments:** float32 (`f`), rounded signed int32 (`i`), or OSC booleans (`T`/`F`,
  nonzero = true). All arguments in a message use the selected format. Non-finite
  samples are dropped; an out-of-range integer reports a sending error.

The node's unconnected Value and Trigger defaults change immediately, without
audio-parameter smoothing. Connected signals retain their source's behavior;
use a gate or stepped automation for clean trigger transitions.

Output needs native audio processing (`--live`, or server `--capture`), but needs
no `--osc-port` listener flag. The native host sends, even when the editor runs on
another computer. The browser editor can edit and save output nodes offline;
standalone WASM and control-only servers show **Native host required**. Offline WAV
rendering and portable/tiny players perform no network output.

Sending follows audio processing, including when transport is stopped, just like
an LFO. Disabling or deleting the node stops sending; reconfiguring its destination
discards queued events from the old configuration. Settings, including enabled
state, persist in saved patches; opening an enabled patch on a live native host
resumes output. Outputs can live in regular groups, but not inside polyphonic
instruments. As external endpoints they are excluded from reusable instrument presets.

The properties panel shows sent/failed packet counts and the latest local send
error. `osc.output.status` exposes the same information; `hello.osc.output` reports
native availability. Successful UDP sends do not confirm receiver delivery.
At most 64 output nodes may be enabled. The two queues each hold 1024 events;
overflow/non-finite samples increment the reported global dropped count.
All encoding and network I/O run on the control thread; audio capture allocates
no memory and takes no locks. No discovery, hostnames, arbitrary text arguments,
OSCQuery or timestamp scheduling are provided.

Example node construction:

```json
{"op":"node.create","id":"visuals","type":"osc.output","parameters":{"value":[0.5]},"data":{"host":"127.0.0.1","port":9001,"address":"/visuals/intensity","format":"float","mode":"continuous","rate":60,"enabled":true}}
```

## Start a listener

```sh
# Native playback, with the browser editor:
sqrctl_webserver --live --osc-port 9000

# Native CLI with a patch (keep stdin open; EOF exits):
sqrctl --patch examples/basic.json --live --osc-port 9000

# A bounded session without stdin:
sqrctl --patch examples/basic.json --live --osc-port 9000 --run-seconds 60

# Explicitly allow a tablet or another computer on your LAN:
sqrctl_webserver --live --osc-port 9000 --osc-bind 0.0.0.0
```

The incoming OSC listener is disabled unless `--osc-port` is supplied. It defaults to `127.0.0.1`;
`--osc-bind` accepts a numeric IPv4 address and is independent of the server's
HTTP `--bind`. Port `0` selects a free port. The actual UDP address is printed
to stderr at startup. Invalid options and occupied ports fail startup.

Without `--live`, parameter edits still work, including for browser followers
connected to the server. Transport needs an active native renderer (`--live`,
or server `--capture`); it cannot start playback in remote browsers. The server
can run with OSC without installed editor assets. OSC is not available during
CLI offline rendering, document dumping or device/plugin listing.

OSC UDP has no authentication or encryption. Use an explicit LAN binding only
on a trusted network. Do not expose the port to the public internet. Datagram
delivery and ordering are not guaranteed, and SQRCTL sends no acknowledgements.

## Address space

| OSC address | Arguments | Effect |
| --- | --- | --- |
| `/sqrctl/param/<nodeId>/<portId>` | 1–32 numbers | Set a signal input's stored values |
| `/sqrctl/parameter` | Node ID string, port ID string, then 1–32 numbers | The same operation, including IDs that cannot appear in an OSC path |
| `/sqrctl/tempo` | One number | Set `master.bpm` (1–1000 BPM) |
| `/sqrctl/transport/play` | None, or one button value | Start native playback |
| `/sqrctl/transport/stop` | None, or one button value | Stop native playback |
| `/sqrctl/transport/panic` | None, or one button value | Release native voices |
| `/sqrctl/transport/seek` | One nonnegative number | Seek to a beat position |

Use stable node **IDs**, not display names. Find IDs and stored values in a
saved patch or the protocol's `snapshot`; `types` describes built-in input
ports. Configure the sender's control range in the parameter's own units, such
as Hz for oscillator frequency. Values are not automatically normalized or
scaled. Send one value for mono, or several values for separate channels.

These are normal `parameter.set` edits: they persist in saved patches, appear
in connected editors, and use the engine's existing validation and render event
path. A connected signal input continues to override its stored default. This
endpoint does not provide audio-rate modulation or transient automation recording.

Play, stop and panic accept no arguments, or a numeric/boolean button value:
zero/false is ignored, and nonzero/true triggers the action. This accommodates
controllers that send both button press and release messages.

For example, send `/sqrctl/param/osc/frequency` with float arguments `220, 221`
to set the `osc` node's left/right frequency. A minimal Python sender for tempo
needs only the standard library:

```python
import socket
import struct

def osc_string(text):
    data = text.encode("ascii") + b"\0"
    return data + b"\0" * (-len(data) % 4)

packet = osc_string("/sqrctl/tempo") + osc_string(",f") + struct.pack("!f", 128)
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
    sender.sendto(packet, ("127.0.0.1", 9000))
```

## Supported wire format and limits

The endpoint implements a deliberately limited subset of the
[OSC wire format](https://opensoundcontrol.stanford.edu/spec-1_0.html):

- Exact addresses, required type tags, ASCII strings, big-endian integers and
  floats. Supported tags: `i`, `f`, `d`, `s`, `T`, `F`. Numeric values must be
  finite and pass the target parameter's engine validation.
- Single messages and immediate bundles, including nested immediate bundles.
  Every bundle must use timetag **1**. Timestamp scheduling, wildcard address
  patterns, blobs, MIDI packets, arrays and other tags are unsupported and rejected.
- At most 16 KiB per datagram, 64 messages, eight bundle levels, and 32 values
  per parameter. The control loop reads at most 32 datagrams per turn.
- The entire datagram is decoded and its addresses/arguments checked before
  any engine call. Consecutive parameter writes, including across nested
  bundles, form one atomic engine transaction. An invalid node, port or value
  rolls back that transaction. A transport command separates transactions;
  earlier successful commands are not rolled back if a later engine call fails.

Network reception and parsing run on the control thread, never in the audio
callback. Delivery follows the host's control-loop timing (about 2 ms in the CLI,
up to the server's 10 ms polling interval before processing); it is not sample
accurate. Rejected datagrams produce a rate-limited stderr diagnostic, and the
listener continues. The control endpoint does not automatically echo parameter
feedback. Discovery, arbitrary incoming address mapping and timestamp scheduling
are not included.

## Validation

CTest's `osc` suite exercises wire decoding, bounds, malformed input, bundle
transactions and transport against a native renderer without audio hardware.
`osc_sqrctl` and `osc_sqrctl_webserver` send real UDP packets, verify saved
parameter state, check server subscription delivery, reject unavailable
transport and malformed bundles, and exercise port conflicts and shutdown.
The shared behavior suite covers output sampling, single-sample triggers, state
retention, queue overflow, configuration validation and callback allocation checks.
`osc_output` checks actual UDP output and encodings against an independent Python
receiver, without audio hardware.
The optional `npm run test:osc -- <server-executable> <web-assets>` browser check
also exercises the properties panel, argument controls, concurrent-edit protection,
live packet counts and the control-only fallback. It needs native audio hardware;
its patch produces no sound.
