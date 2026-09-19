# SQRCTL service concept — shared session, local playback

> Concept only. No implementation.
>
> The service turns the existing SQRCTL core + editor into a hosted experience
> where a user opens or creates a track at `https://sqrctl.de/p/<guid>`, the
> **audio engine runs locally in their browser** (WASM + AudioWorklet), the
> **patch state stays synced with a server**, and sharing the link lets others
> **join the same session**. The collaboration is **remote, local playback** —
> people edit and play *together but independently*, not in sample-synchronized
> ensemble.

---

## 1. The core idea, reframed

The engine and protocol are already built so the **same editor page** can talk to
an engine running *locally in the page* (WASM AudioWorklet) or *across a network*
(WebSocket to a native server) — one JSON control protocol, transport-agnostic
(`SqrctlClient` + pluggable `Transport`). The service reuses that directly.

The defining choice:

- **The server is a control-only authority.** It holds the shared document and
  mediates edits. It does **not** render audio and does **not** own any audio
  device.
- **The browser renders audio locally.** Each person's AudioWorklet compiles the
  mirrored patch and plays it on their own device at their own clock.
- **The service syncs the *patch* and *transport*, not live performance.** MIDI
  and note-play are a **local** thing for whoever is playing; raw MIDI is **not**
  routed between browsers (it doesn't make sense for remote, local playback).

Consequently the service is far cheaper than a cloud audio platform: **the server
pays no audio DSP at all.** Its work is JSON validation, replication fan-out,
storage and (eventually) asset delivery.

This is exactly the *rendering-follower / state-listener* split the PLAN already
describes. What's new is making the authority durable and addressable by a
`<guid>`.

---

## 2. Two deployment modes — keep them separate

| Mode | Who renders audio | Use case | Network |
| --- | --- | --- | --- |
| **Service (`sqrctl.de/p/<guid>`)** | **the browser** (local WASM AudioWorklet) | **remote collaboration, local playback** | Internet; many sessions; server is control-only |
| **`--live` native server** | **the server** itself | **local / LAN collaboration** — a machine with speakers plus a tablet controller, or one shared audio source for a room | LAN; the server *is* the audio source |

The audio-on-server (`--live`) path is **not** the public service. It stays a
LAN/local-collaboration tool. The public service is control-only; audio is
always in the browser. Keeping these distinct is what makes the service scale:
the server never touches an audio device or an audio callback.

**Why "no cross-browser MIDI" is correct here:** live performance (playing a
keyboard, improvising) is inherently *local* — you hear it where you are. The
engine already says *"live performance-event fan-out to additional local
renderers is not implemented; their performance clocks remain independent."* The
service leans into that: it shares the *what* (patch) and the *when* (transport
requests), and leaves *performance* to each local renderer. A controller session
drives **its own** local playback. Synchronizing live MIDI across people is the
LAN/`--live` (or a future "live session") use case, not the service.

---

## 3. v0: anonymous, create/open by `<guid>`

v0 has **no accounts**. A `<guid>` is both the document id and the access secret.

```
GET https://sqrctl.de/p/<guid>
  ├─ exists  → load its stored snapshot, attach a session, render locally
  └─ absent  → create a new document with that guid, start empty, attach
```

- The **server** attaches as a session to that track's authority (or warms it —
  see §5). The **browser** renders locally.
- Sharing the link = handing someone the way to attach a session. The protocol
  already enforces *"client JSON cannot assert ownership of another session"* and
  lets the authority assign session identity — v0 just makes that identity the
  unguessable `<guid>`.
- **Access = the guid.** Make guids long random values (not enumerable). Optional
  v0.1: a coarse read/edit token in the URL (`?token=…`) so a share link can be
  "listen only" vs "edit." No accounts, no auth system.
- The existing bridge is deliberately loopback-only and *"does not introduce a
  user account/authentication service."* v0 keeps that posture but moves it
  behind an unguessable guid instead of loopback.

This removes the hardest new surface (identity/permissions) from v0. The work is
**instancing** (§5) and **storage** (§5.4), not auth.

---

## 4. What syncs vs. what stays local

This boundary is already defined by the engine; the service just honors it.

| Syncs through the server (the shared document) | Stays local (never replicated) |
| --- | --- |
| Node tree, connections, parameters | Compiled call list / operators |
| Sequencer patterns, automation lanes | Audio buffers, delay history |
| Presets (fully embedded) | Oscillator phase, current voices, PRNG |
| **Transport: tempo; play / stop / seek requests** | Block size, sample rate, active device |
| Virtual device *endpoints* and their wires | **Live MIDI / note performance** |
| Per-user metadata (positions, cursors, presence) | Whether "Audible" is on |

The **shared** thing is *what the patch is* and *whether it's playing at all*
(transport). The **local** thing is *how and when you actually perform it*. This
is what makes "remote collaboration, local playback" work without clock sync.

---

## 5. The hard part: instancing many tracks and users

The instancing question is **server-side**. It is more tractable than it looks
because audio moved to the browser. This section is the heart of the concept.

### 5.1 What actually runs where

- **Browser** = one WASM `Engine` per tab, in an AudioWorklet. Each tab is its
  own isolated engine. **There is no instancing problem here** — isolation is
  free; the browser pays its own CPU and audio device.
- **Server** = one **authority per track**. A track's authority is an `Engine` in
  **state-listener mode**: it holds the document, validates transactions,
  broadcasts canonical changes, and manages sessions — but **renders nothing and
  owns no audio device**.
- **The browser is a rendering follower** of that authority (mirrors the tree,
  compiles and renders locally).

So "serving N tracks × M users" means: **N authorities** (control-only engines)
and **N×M sessions** (WebSocket connections) attached to them. No audio callbacks
on the server.

### 5.2 Per-track cost (control-only)

An `Engine` in state-listener mode holds the document and its subscriptions. The
document's resource limits are the per-track cost (from README):

- 512 nodes, 2048 connections, 32 channels, 2048 instructions/program
- 32 instrument instances, 32 voices/instrument, 65,536 expanded voice
  instructions, 512 MIDI routes, 4096 scheduled live events
- 32 MiB prepared sample/delay storage (only if the authority *compiles* a plan)
- automation: 128 lanes, 262,144 scalar values

A **control-only authority that does not render** needs the document model and
subscriptions; it does **not** need an audio device or a prepared render plan.
The biggest cost is *compilation for validation* — which we can drop (5.3).

Per-session cost is bounded by the server's existing limits: 1 MiB inbound
message cap, 8 MiB per-client write queue, up to 256 cached requests for dedup,
bounded subscription outboxes. A slow client gets `resync_required` instead of
silently diverging.

### 5.3 The two constraints that shape the layout

**Constraint A — one control producer per engine.**
The engine contract says: *"Use exactly one control producer for an engine; call
`submit`/`poll`/`service` on that control thread."* Audio runs on separate
threads; control is single-threaded per engine. So **each authority wants its own
control thread** (or a thread that owns it exclusively).

**Constraint B — the current server is one event loop.**
`hosts/server` says: *"The main thread owns every socket and all engine control
operations."* That is one engine, one thread — fine for a LAN demo, not for many
tracks.

The lever that makes instancing cheap:

> **Run the authority replication-only (no compile, no render).**
> Then a track's control work is just *apply a JSON patch to the document and
> broadcast the accepted change to N subscribers* — bounded, cheap, and
> multiplexable. The **browsers** do the compilation and rendering.

This is supported by the engine's own contract: *"A slave with an unsupported
local plan still advances its shared tree and reports local execution failure."*
If a browser can't compile an edit (e.g. it would overflow that browser's
capacity), the shared tree still advances and that browser reports local failure
and falls back — the authority need not have compiled to know. The trade-off is
that the authority no longer *rejects* an edit that overflows some client; for a
service with generous limits (512 nodes) and cheap clients, that is acceptable,
and it removes the dominant CPU cost.

(If you want the authority to *validate* capacity, it can still compile — but
only on **structural** edits, which are infrequent, not on every parameter
change. Parameter edits use the typed event path and never recompile. So
compilation cost stays low even if you keep it.)

### 5.4 Cold / warm tracks — the real scalability answer

You do **not** host every track as a live authority. You host **active** tracks;
the rest are cold.

| State | What it is | Cost |
| --- | --- | --- |
| **Cold** | a stored snapshot on disk; no engine running | ~storage only |
| **Warming** | loading an `Engine` from the snapshot on first attach | one-time |
| **Warm** | live authority; accepting sessions; replicating | one control thread + N session outboxes |
| **Reaping** | last session gone + idle timeout → save snapshot, drop engine | back to cold |

This bounds concurrent live engines to **tracks that currently have people in
them** — not the total number of tracks ever created. A public service has
thousands of tracks but only a small active fraction at any moment; the rest sit
as cheap snapshots. This is the single biggest lever for serving many tracks.

Storage per cold track = the snapshot (a versioned JSON document; format 1) plus
eventually assets. Presets and sequencers are **fully embedded** in the patch,
and no-sample patches (e.g. `examples/track.json`, the feedback-delay preset)
need **no external assets at all**, so many tracks cold-store with nothing but
the snapshot.

### 5.5 A concrete layout

```
                      ┌───────────────────────────────────────────┐
                      │            gateway / router               │
                      │   guid → active worker  (maps + TLS)      │
                      │   + cold storage index  (which disk)      │
                      └───────────────┬───────────────────────────┘
                                      │
        ┌─────────────────────────────┼──────────────────────────┐
        ▼                              ▼                          ▼
   ┌─────────┐  thread-per-engine  ┌─────────┐  ┌───────────────────┐
   │ worker 1 │  warm tracks:       │ worker 2 │  │ cold storage     │
   │ ─ eng A  │  one authority      │ ─ eng C  │  │ (snapshots by    │
   │ ─ eng B  │  = one control      │ ─ eng D  │  │  guid, + assets) │
   │          │  thread, many       │          │  └───────────────────┘
   └─────────┘  sessions each       └─────────┘
```

- **Network thread** demuxes socket I/O to the owning track's control thread via
  a queue (the current server has one thread do both; split it for many tracks).
- **Thread-per-engine** (one control thread per authority) respects constraint A.
  A worker process hosts a bounded pool of them.
- **Scale horizontally** by adding workers; the router maps `<guid>` → worker.
- **Cold storage** is just files/DB keyed by guid; warming = load snapshot into
  an `Engine`; reaping = save snapshot, drop engine.

Two viable extremes:
1. **Many engines per worker** (thread-per-engine pool). Denser, good when the
   authority is replication-only and control work is cheap.
2. **One engine per worker / process**. Simplest isolation, cleanest failure
   boundaries; the router just points a guid at a whole worker. Use this first
   while proving the design, then densify.

### 5.6 Replication fan-out — bounded, and mostly cheap

When a session commits an edit, the authority broadcasts the accepted change to
all subscribers:

- **Parameter edits** are small RFC 6902 patches (cheap).
- **Structural edits** send more, but are infrequent.
- **Transport** (play/stop/seek) is a small local-performance relay.
- Fan-out cost is **linear in N subscribers per edit**, bounded by the 8 MiB
  per-client queue; a stalled client is disconnected, not a resource sink.

Because audio and live performance are **not** replicated (only the patch and
transport are), the fan-out stays small. The expensive "stream the audio" path
is deliberately never taken on the server.

### 5.7 What the browser side costs (free of instancing)

- Each tab is its **own** WASM engine + AudioWorklet; fully isolated; the
  browser pays its own CPU and audio device. No server-side instancing concern.
- A **controller** session may be control-only (no local audio) — the lightest
  join, just relaying performance into your own local playback.
- Native/WASM parity is already tested (zero sample difference on the basic
  patch; 4.47e-8 over the full 32-second track), so "server is authority,
  browsers render locally" is sound-safe by construction for *structure*.

---

## 6. Roles (all the same page, differ by capability)

| Role | Audio | Renders | Sends |
| --- | --- | --- | --- |
| **Editor** | no | no | transactions (arrange the patch) |
| **Player** | yes (local) | yes | transport + **local** performance |
| **Controller** | no | no | MIDI / parameter schedule for **their own** local playback |
| **Owner** | yes | yes | everything |

These map onto the engine's existing **state-listener / rendering-follower /
contributed-device** split. A person can join as a player and *also* add a
controller without another device. There is **no ensemble**: a controller does
not pipe raw MIDI to another browser's renderer — that is LAN/`--live` or a
future "live session," not the service.

---

## 7. v0 scope — what's in, what's explicitly out

**In v0:**
- `sqrctl.de/p/<guid>`: create or open a track by guid, anonymous.
- Control-only server authority per track; browser renders locally.
- Cold/warm track lifecycle + horizontal workers + a guid→worker router.
- Shared document + transport; independent local playback.
- Session-owned virtual MIDI (a controller drives *their own* local playback).
- Storage of snapshots (and, for asset-bearing tracks, the assets).

**Out of v0 (deferred, and mostly already deferred in PLAN):**
- **Ensemble / synchronized live performance** — sample clock sync and
  cross-browser live-MIDI fan-out (explicitly not implemented). This is the
  `--live`/LAN path or a future "live session."
- **Remote audio streaming** from the server (the "one master audio everyone
  listens to" mode) — deferred in PLAN; not needed for local playback.
- **Accounts, permissions, multi-writer merging, leader election** — v0 is
  anonymous by guid; the engine already does single-authority ordering.
- **Automatic physical-device rebinding, SysEx/UMP, plugin hosting** — already
  out of the core's current boundaries.

---

## 8. Open questions

1. **Replication-only vs. validating authority.** Drop compilation on the
   authority (cheapest, lets a client report local failure) or keep it only for
   structural edits (validates capacity). v0 could start replication-only.
2. **Cold/warm thresholds.** Idle timeout for reaping; warm-on-attach; what "a
   track is active" means (≥1 session). Storage format/latency for warm-up.
3. **Asset delivery.** Sample-bearing tracks need their assets fetched locally
   to render the same plan; `asset.put` is local and content-transfer is
   deferred. Most v0 tracks avoid this (embedded presets, no-sample patches), but
   it's the first real gap once sample patches are shared.
4. **Layout: one-engine-per-worker vs. dense thread-pool.** Start simple
   (process-per-track or small pool), densify after measuring control-thread and
   fan-out cost.
5. **Perception vs. reality.** Be explicit in the UI that multiple browsers are
   *not* sample-synchronized: this is collaborative editing + independent local
   playback, not a live ensemble.

---

## 9. Summary

- **The service is "shared session, local playback."** The server is a
  **control-only authority** per track; **audio renders locally in each
  browser**; the service syncs the **patch and transport**, not live performance.
- **`--live` server audio is a separate, LAN/local-collaboration mode** — not the
  public service.
- **v0 is anonymous by `<guid>`** — no accounts; the guid is the access secret.
- **The hard part (instancing) is tractable** because audio is off the server:
  run the authority **replication-only**, keep tracks **cold** and **warm** on
  demand, and **thread-per-engine / process-per-track** behind a guid→worker
  router. Fan-out is bounded and cheap; the browser pays its own rendering.
- **The genuinely deferred work** (not v0) is ensemble/clock sync, remote audio
  streaming, accounts, and asset transfer — all already listed as future in
  PLAN, and none required for the core "work together remotely, play locally"
  experience.
