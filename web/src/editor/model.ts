import { applyPatch, type Operation } from 'fast-json-patch';
import type { EngineDocument } from './types';

// A mutable mirror of the engine document. The editor subscribes to the whole
// document; the engine delivers a `state.snapshot` (full document) followed by
// `state.changed` RFC 6902 patches against that exact snapshot. Applying patches
// keeps the local mirror in sync without re-snapshotting after every edit.
export class DocumentModel {
  document: EngineDocument | null = null;
  revision = '0';

  constructor(initial?: EngineDocument) {
    if (initial) this.set(initial);
  }

  get ready() {
    return this.document !== null;
  }

  // Replace the whole document (from a snapshot).
  set(doc: EngineDocument) {
    this.document = doc;
    this.revision = doc.revision;
  }

  // Apply an RFC 6902 patch to the current document.
  applyPatch(patch: Operation[]): void {
    if (!this.document) return;
    // fast-json-patch v3 returns an array of { newDocument, result } per op;
    // mutate in place (4th arg) and take the final document.
    const results = applyPatch(this.document, patch, false, true);
    const last = results[results.length - 1];
    if (last) this.document = last.newDocument;
    // revision may be absent if unchanged by this patch; keep the latest.
    if (this.document?.revision) this.revision = this.document.revision;
  }

  node(id: string) {
    return this.document?.nodes.find((n) => n.id === id);
  }

  edge(id: string) {
    return this.document?.connections.find((e) => e.id === id);
  }

  // Find edges touching a node (either endpoint).
  edgesOf(id: string) {
    return this.document?.connections.filter((e) => e.from === id || e.to === id) ?? [];
  }
}
