# Web editor deployment and hosted document services

The core repository owns the editor, local file operations, engine connections,
and the client contract below. The separate `sqrctl-de` repository owns
the landing page, accounts, storage, billing, share routes, and hosted rooms.
The editor works without any of those services or an account.

## Main menu configuration

Serve `/sqrctl.config.json` at the origin root or inject
`window.SQRCTL_CONFIG` before starting the editor. The
[example configuration](../web/sqrctl.config.example.json) shows a hosted
deployment. It is an example only: it is not copied into the build and its
endpoints must be implemented by the hosting application before enabling them.

The served configuration is fetched with `cache: no-store`, including when an
engine is selected by URL or injected configuration. A missing, invalid, offline,
or timed-out configuration falls back to local defaults; startup waits at most
three seconds for the request. Optional malformed fields are ignored.

Engine selection keeps this precedence:

1. Injected `wsUrl` / `localEngine` settings.
2. The existing `?wsUrl=...` query parameter.
3. Served `wsUrl` / `localEngine` settings.
4. The local browser engine.

An endpoint implies remote mode unless `localEngine: true` is explicit. An
injected mode may use a query endpoint; `localEngine: false` without an endpoint
uses same-origin `/sqrctl`. Injected `menu`, `services`, and `links` fields merge
over the corresponding served fields and do not select an engine.

| Setting | Default / behavior |
| --- | --- |
| `menu.newProject` | `true`; creates an empty project after replacement confirmation |
| `menu.openFile` | `true`; opens a local JSON file after replacement confirmation |
| `menu.download` | `true`; downloads the current project as JSON |
| `menu.connect` | Enabled in WebSocket mode, hidden in local mode; explicitly set `true` to allow choosing a server from local mode |
| `menu.about` | `true`; set `false` to hide About SQRCTL |
| `services.snapshots` | POST URL; enables **Share snapshot…** when present |
| `services.projects` | POST URL; enables **Save a cloud copy…** when present |
| `services.sourceExport` | POST URL; enables **Source export…** when present |
| `links.home` | **SQRCTL home** link |
| `links.documentation` | **Documentation** link |
| `links.source` | **Source code** link |
| `links.downloads` | **Native downloads** link |
| `links.projects` | **My projects** link |
| `links.collaboration` | **Collaboration…** link to the hosting site's room workflow |
| `links.account` | **Account** link |

Links are hidden when absent and open in a new tab to preserve the editor.
Service/link URLs can be absolute or relative to the editor page, and must use
HTTP(S) without embedded credentials. Root-relative paths are recommended.
No service is inferred from the hostname, a WebSocket connection, or a login.
Configuration controls presentation, **not authorization**; services must enforce
access independently. It must not contain API keys or other secrets.

The SQRCTL button remains visible at narrow widths. The menu supports arrow
keys, Home/End, first-letter navigation, Escape, Tab, and outside-click dismissal.
New/open and uploads are unavailable while a pattern editor is open or a take is
armed, recording, finishing, or awaiting insertion/discard. Downloads are also
disabled in those states to avoid implying the unfinished take/draft is included.
Other unapplied property/settings drafts are not part of the saved document.
**Song info…** edits `document.data.title` and `artist` (up to 200 characters
each), and `description` (up to 4000 characters). Fields are optional, surrounding
whitespace is trimmed on save, and description line breaks are retained. These
are normal undoable document edits that preserve unrelated metadata. Concurrent
changes to an edited field require reloading the draft before applying it.
Saved snapshot files replace the document. Existing construction files with an
`operations` array instead apply that batch to the current document; the import
confirmation describes that distinction.

In remote mode, new/open are labelled **Clear shared project…** and
**Load into shared engine…** and confirm that every connected editor is affected.
Hosted deployments should set `menu.newProject`, `menu.openFile`, and
`menu.connect` to `false` if document replacement/engine selection belongs to
their room or project workflow. Local download remains independently available.

## Document creation API, version 1

Both configured endpoints accept the same request, sent only after the user
confirms the upload in the editor:

```http
POST /api/v1/snapshots
Content-Type: application/json
Accept: application/json
```

```json
{
  "v": 1,
  "document": {
    "format": 1,
    "revision": "...",
    "nextId": "...",
    "nodes": [],
    "connections": [],
    "data": {}
  }
}
```

The snapshot confirmation dialog includes an editable song title, initialized
from the current project. **Create link** applies that title as an undoable edit
before uploading the resulting document. If uploading fails, the local title
remains saved and the same dialog can retry. Cancelling before submission changes
nothing. A title changed in another editor while the dialog was open must be
reloaded first; it is never silently overwritten. Existing snapshot links retain
their original metadata.

The document above illustrates the shape; the client sends the complete current
engine snapshot, including mandatory nodes, editor metadata and project data.
The hosting service must validate the document and enforce request/storage limits.
Document `revision` is the engine revision, not a cloud storage concurrency token.

Return `201 Created` with a JSON body:

```json
{
  "id": "opaque-service-assigned-id",
  "url": "https://sqrctl.de/s/opaque-share-id"
}
```

For cloud copies, return a project URL instead, for example
`https://sqrctl.de/projects/opaque-project-id`. `id` must be a nonempty string;
`url` must be an HTTP(S) link and may be relative to the endpoint. The editor
uses the returned URL verbatim after resolution; it does not construct a route
from the ID or assume that the ID is a content hash.

Snapshot creation publishes an immutable, unlisted copy accessible to anyone
with its link. Cloud creation creates a new account-owned project copy. Neither
operation overwrites an existing cloud project, switches the active document,
enables background sync, or marks subsequent local edits as saved. The response
dialog exposes a selectable link, Copy link, and Open link.

The client sends same-origin cookies (`credentials: same-origin`) and never
sends credentials to a different origin. A separately deployed API can be
reverse-proxied under the editor origin. Cross-origin services must permit CORS
and work without ambient credentials from this client. Authentication and CSRF
protection belong to the service. Login redirects are not followed; return `401`
so the editor can direct the user to sign in on the hosting site.

The UI distinguishes `401` (sign in), `403` (not permitted), and `413` (size limit).
Other non-success responses are reported with their HTTP status. Requests time
out after 30 seconds and are never retried automatically. An interrupted request
may have created a copy; the service should let users find it in My projects.
API traffic is outside the service worker's application asset cache.

Version 1 supports self-contained synthesis documents. Engine sample assets
are currently stored outside the JSON snapshot, so the client rejects projects
containing `sample` or `sequencer.wave` nodes before uploading. A portable asset bundle/upload
contract must be added before those projects can be hosted without data loss.

## Source export API, version 1

`services.sourceExport` receives a JSON POST with `{v: 1, document, seconds,
sampleRate}`. `document` is the complete current engine snapshot. The export
dialog accepts durations from 0.1 to 600 seconds, including tails, and sample
rates of 44100, 48000 or 96000 Hz. Upload begins only when the user selects
**Download source ZIP**. The project and its saved/dirty state remain unchanged.

Return `200` with `Content-Type: application/zip` and an archive containing the
standalone song player and build support. The editor assigns a sanitized
`<project-title>-source.zip` filename. Failed responses may return a JSON
`{error: {message: "..."}}` diagnostic; proxy errors fall back to an HTTP-status
message. Requests use same-origin credentials, reject redirects, time out after
130 seconds and abort when the user cancels or closes the dialog. The hosting
service should cancel conversion on disconnect and enforce its own document,
duration, concurrency, time and resource limits. API responses must not be cached.

The sqrctl.de implementation uses the core's existing `sqrctl_export` CLI;
the editor has no server executable paths or knowledge of that deployment.
With Sampler nodes or Wave patterns, the request also includes a `samples`
array of `{id, name, sampleRate, channels, frames}` descriptors, one per
referenced audio ID. The browser sends the basename and omits the audio.
The ZIP includes `samples.json` and `samples.h` when the player needs
[external sample buffers](tiny-export.md#external-samples). Snapshot and
cloud-copy uploads remain disabled for both node types.

The fixed-tempo converter starts at arrangement time zero and rejects live
inputs, sample-driven MIDI generation and changing tempo. It does not export the current
playhead or unsaved live-launch performance.

## Share URLs and project loading

The `sqrctl.de` application owns routes such as `/s/<hash>`, their access policy,
retrieval endpoints, previews, and expired/revoked-link pages. The editor accepts
a generic same-origin launch configuration via `?config=/path/to/config`;
it never parses the site's share routes. The site can add this to its config:

```json
{
  "localEngine": true,
  "document": {
    "url": "/api/v1/snapshots/example/document",
    "recoveryKey": "snapshot:example"
  }
}
```

Both URLs must be HTTP(S), same-origin, and without credentials. Redirects are
rejected. `recoveryKey` must contain 1–128 ASCII letters, digits, colons,
underscores or hyphens. The editor uses `local:<recoveryKey>` as its recovery
identity, preserving the ordinary `local` draft. An existing recovery draft
takes precedence over refetching the initial document. Otherwise, the document
is fetched with `no-store` and a 15-second timeout before edits are enabled.
The usual 3-second configuration timeout still applies.

Unlike the default config's offline fallback, a failed explicit launch is an
error: it cannot open an unrelated default project. Explicit launches require
an online configuration response, even if their local draft exists. Document
launches are rejected in remote-engine mode, so following a link cannot replace
another engine's shared document. The service must choose stable, distinct
recovery keys. The site repository's API guide specifies its concrete handoff.

Production builds support a non-root Vite base (for example `--base /app/`),
including the unbundled engine assets. Runtime config defaults to the origin-root
`/sqrctl.config.json`; it is not bundled into the app or its service worker cache.

Likewise, the collaboration menu link opens the site's workflow; it does not
create a room or upload a document. Room creation and persistent project
updates need separate APIs with ownership and revision checks. The core engine's
WebSocket protocol remains separate from the HTTP document-creation API.

## Collaboration and audio scope

Hosted browser collaboration means **edit together**: the server owns the
document and each browser renders audio locally using a WASM follower. BPM and
graph edits are shared; playback, seek, monitoring, and performance MIDI remain
local. The toolbar calls this **Shared editing**.

A native server started with `--live` owns playback and physical audio/MIDI;
clients on the same LAN control that central audio server. The toolbar calls
this **Audio server**. This is the intended collaborative live-performance
mode. No internet audio streaming or synchronized browser performance is added.
The existing `hello.audio.live` capability selects these paths independently of
which document services are configured.

## Validation

`npm run typecheck`, `npm test`, and `npm run test:menu` from `web/` cover config
precedence and validation, HTTP failures, the real WASM file round trip, menu
keyboard/focus behavior, narrow layouts, and mocked external service workflows.
The browser suite accepts the existing `SQRCTL_BROWSER` executable override and
`SQRCTL_TEST_URL` when using an already-running editor.
Production PWA tests also accept a build directory as their first argument;
the PWA and native-server suites accept `SQRCTL_SCREENSHOT_DIR` for their output.
