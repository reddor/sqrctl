# Preset system proposal

Status: synthesis preset capture, validation and insertion are implemented in the
shared native/WASM core. The editor has built-in and browser libraries, file
import/export, independent instance insertion with undo/redo, and an optional
persistent server library exposed by the WebSocket bridge. Sample dependency
transfer, audition and updating existing instances remain future work. The
sections below retain the design and describe those future extensions explicitly.

Current limits: version 1 packages, 900 KB per package, and 480 nodes/connections
combined per preset so both insertion and editor undo/redo remain atomic. The
server provider is enabled with `--preset-dir`; one bridge process owns that
repository. It supports 128 current entries and 32 MiB including retained
revisions. Browser libraries use IndexedDB and report storage/quota errors.

The goal is to save a group or instrument and insert it from the palette like a
normal node, whether the editor controls a local WASM engine or a remote engine.

## Core decisions

1. A preset is a portable graph definition. Library storage and the engine that
   receives an instance are independent choices.
2. Dropping a preset creates an ordinary, editable group/instrument with fresh
   runtime identities. It participates in navigation, copy/paste, save/load and
   undo like an existing group. Each instance contains its complete definition.
3. Library updates create new preset revisions. Existing instances keep their
   contents. An eventual explicit update command needs separate rules for local
   edits, port changes and preservation of runtime state.
4. Hosts own persistence and asset transfer. The shared C++ control/model layer
   owns graph validation and instantiation; the renderer has no library or file
   access.

## Libraries and engine targets

The palette exposes these sources, each with a visible origin:

| Library | Persistence | Intended use |
| --- | --- | --- |
| Built-in | Bundled, read-only packages | Factory instruments, effects and utilities |
| My presets | IndexedDB in this browser profile and web origin | Personal library, usable with any connected engine |
| Server presets | Persistent repository managed by a native/server host | Shared library accessible to multiple editors |

All three use the same package format. File import/export transfers presets
between libraries and provides a portable backup. Browser storage is scoped to
the editor's origin, not the selected engine URL: changing the engine should
retain My presets, while visiting a different editor origin creates a different
browser library. This differs from the existing recovery drafts, which are
intentionally keyed by engine endpoint.

A library provider connection is separate from the active engine connection.
Server configuration may advertise a library service; switching to local audio
can retain that library connection. A stable library ID identifies a repository
across host restarts, independently of engine epoch and session ownership.

| Insertion | Required work |
| --- | --- |
| My presets -> local WASM | Read package, validate, instantiate locally |
| My presets -> remote engine | Transfer definition/dependencies, instantiate at the authority |
| Server presets -> remote engine | Resolve an exact package revision, ensure dependencies, instantiate |
| Server presets -> local WASM | Fetch package/dependencies, instantiate locally |

An unavailable server library leaves its source unavailable; it does not affect
already inserted instances. Explicitly downloaded packages may remain usable
from a cache or My presets. A control-only editor checks compatibility with its
target engine rather than requiring the browser to render the preset itself.

## Portable package

Use a versioned JSON envelope for the first, synthesis-only packages. Reserve a
dependency manifest so the format can grow to include sample blobs. A package
contains:

- A format identifier/version, stable preset ID, immutable content revision,
  title, description and tags. The library's own change revision is separate.
- One root group or instrument, all descendants and internal connections, using
  IDs local to the package. Nested preset instances are included as full graphs.
- Authored parameters, operator settings, patterns, internal automation, names,
  relative layout and slider min/max/step settings.
- Required node types and their schema versions, plus requirements on insertion
  context and external assets. Requirements are validated or recomputed from
  the graph, not trusted solely because they appear in the manifest.

The group's actual port nodes define its public interface. A cached port summary
helps browsing but is derived from that graph. Public port IDs stay stable even
when their display names change. Capture includes the group's current authored
input values, including channel vectors; it does not capture smoothed DSP values.

Definition ID, package-local node IDs and inserted node IDs have different jobs.
Each insertion allocates fresh node/connection IDs and node incarnations. Internal
parent links, wires and automation targets are remapped. Unrelated existing nodes
retain their identities and benefit from the current DSP state migration.

Runtime state, document revision/nextId, host paths, device ownership, performance
events and the document's global transport state are excluded. The inserted root
records optional provenance (preset ID, content revision and library ID) in
metadata, which is descriptive rather than a dependency needed to load the patch.

## Boundary and context rules

The initial capture action operates on one existing group or instrument. Multiple
selected nodes can use the existing Group selection action first. This gives the
user a concrete interface to name and edit before saving.

External wires attach to that interface and are not captured. References inside
operator data require the same treatment as wires: automation within the preset
must target a node within it. Capture reports a lane that targets outside the
group and asks for the boundary to be resolved. Outside automation affecting the
group remains part of the original patch, with a notice during capture if needed.
Reference remapping follows each node type's schema; arbitrary metadata strings
are not treated as node IDs.

A voice utility containing `note` nodes may require an enclosing instrument. An
instrument preset, or a group containing instruments, cannot be inserted beneath
another instrument under today's graph rules. Validate the entire destination
context, not just the preset root's type. The palette can explain an unavailable
drop, such as "Requires an instrument" or "Instruments cannot be nested".

Portable presets use public signal/MIDI ports for host input and output. For the
first version, capture of hardware endpoint nodes reports that they must be moved
outside the preset boundary and connected through group ports. General patch
templates with explicit unbound hardware slots can follow as a separate feature.
No insertion acquires a MIDI device or restores another session's ownership.

## Validation and insertion

Implement shared control/model primitives for capture, validation and insertion,
with proposed protocol names `preset.capture`, `preset.validate` and
`preset.instantiate`. These operate on definitions, not filesystem locations.
They must have matching native and WASM semantics.

Insertion sends the exact definition revision, destination parent, placement and
expected document revision. The authoritative engine remaps IDs, constructs a
candidate document, validates and compiles it, then commits once. The response
returns the inserted root, ID mapping and committed document revision. If another
editor changes the patch, reconcile and revalidate against the new destination;
preserve request deduplication when retrying an uncertain response.

One insertion creates one history entry. Undo removes the inserted instance;
redo restores its authored contents with normal fresh-lifetime semantics. Saving,
renaming or deleting a library entry is separate from patch history and does not
edit the running patch. A failed insertion leaves the graph and active plan unchanged.

Existing copy/paste helpers are a useful reference for capture and remapping, but
the portable contract needs stronger dependency and context checks. The existing
transaction path is limited to 512 operations even though the graph allows 512
nodes and 2,048 connections. A dedicated insertion primitive should build a single
candidate directly, subject to graph/resource limits; it should not split a large
preset across multiple visible edits. Undo/redo must likewise support the chosen
preset size, or the first version must enforce an explicit lower insertion limit.

Compatibility discovery should advertise preset format versions and node schema
versions alongside relevant limits. Check unknown types, ports, channel defaults,
automation references, nesting, graph capacity and compiled operator capacity.
A structurally valid imported package can remain in a library even when the
current target cannot instantiate it. The UI shows a specific compatibility
reason; it must not substitute different operators silently.

## Samples and replication

This is the main portability gap in the current engine. `asset.put` supplies an
immutable mono float array to one engine instance; snapshots replicate only the
reference. There is no asset read-back or dependency transfer protocol, and sample
rate is implicit in the current sample representation.

Sample-backed presets need a manifest with content hashes, encoding, channel
count, sample count and source sample rate; retrieval of referenced data; and a
bounded transfer path. Current control requests have a 1 MiB JSON size limit, so
larger sample packages require chunked or binary transfer. Define conversion to
the engine's supported format explicitly, including resampling across engine
sample rates. A filename or host path is not sufficient portable identity.

Stage dependencies by hash and validate availability before committing the graph.
An aborted insertion may leave reclaimable cached assets, but no partially added
nodes. Asset lifetime must cover the active patch, undo/redo and any in-flight
render plans. Do not delete sample data just because its library entry is removed.

In master/follower configurations the authority commits the graph once and
followers replicate the resulting nodes. Preset libraries do not need to be
replicated as document data. Rendering followers do need the referenced assets;
they must fetch them before activating the new render plan, retain their previous
plan while waiting, and surface readiness/failure rather than silently omitting
sample playback. Control-only followers need only the document and manifest.

The first release can support self-contained synthesis presets while the asset
manifest is specified. Sample-backed capture should become available with the
dependency-transfer implementation, with a clear explanation in the meantime.

## Host library service

Define a repository interface with list/search, get exact revision, save revision,
rename/tag and delete. An IndexedDB provider and a native filesystem provider
implement it. A host adapter may expose `library.*` messages over the existing
connection, advertised as an optional capability; these are host requests, not
automatic master/follower graph relays.

Server writes use a repository revision precondition to avoid one editor silently
overwriting another's save. Advertise read/write capabilities and honor whatever
authentication and access model the host uses. Engine MIDI session IDs are not
persistent user identities or library access policy. Save destinations are explicit
in the UI; library reads and auditioning do not imply permission to publish a preset
to the server library.

## Suggested delivery order

1. Specify the package and core invariants, then add shared capture/validate/
   instantiate support with native/WASM parity tests. Support group/instrument
   synthesis presets and context-dependent voice utilities.
2. Add My presets and built-in providers, Save as preset in group properties and
   the context menu, import/export, search and palette drag/drop. Provide title,
   description, tags and an interface preview. Convert the starter instrument's
   synth group into a built-in preset; keep its keyboard/sequencer/output demo
   wiring as a separate convenience action.
3. Add the persistent server provider and optional host library service. Exercise
   cross-library insertion with both engine modes, two clients saving concurrently,
   reconnects and host restarts. Provider separation is designed from step 1.
4. Add complete sample dependencies and rendering-follower readiness. Consider
   audition in an isolated preview engine and explicit instance updates afterwards.

Audition should not play notes or add nodes to a remote live patch merely because
the user selects a library item. Preview audio requires a deliberate action and
an engine capable of the preset's node types.

Acceptance checks include nested groups; independent repeated inserts; preserving
public ports, defaults and slider ranges; internal automation remapping; context
errors; offline/unavailable libraries; MIDI ownership exclusion; failed insertion
atomicity; save/load without the source library; undo/redo; version incompatibility;
local-to-remote and server-to-local transfer; and size/resource-limit errors.
