import type { EngineDocument } from './types';

export interface RecoveryDraft { version: 1; savedAt: string; document: EngineDocument }
export const recoveryKey = (endpoint: string) => `sqrctl.recovery.v1:${endpoint}`;
export class RecoveryConflict extends Error {}

// Each tab remembers the exact value it opened or last wrote. Engine revisions
// and timestamps alone can coincide in two independent local sessions.
export class RecoverySlot {
  private readonly key: string;
  private baseline: string | null = null;
  constructor(endpoint: string) { this.key = recoveryKey(endpoint); }

  read(): RecoveryDraft | null {
    this.baseline = localStorage.getItem(this.key);
    if (this.baseline === null) return null;
    const draft = JSON.parse(this.baseline) as RecoveryDraft;
    if (draft?.version !== 1 || draft.document?.format !== 1 || !Array.isArray(draft.document.nodes) || !Array.isArray(draft.document.connections)) throw new Error('The recovery draft is not a valid patch.');
    return draft;
  }

  write(document: EngineDocument, mode?: 'overwrite') {
    const draft: RecoveryDraft = { version: 1, savedAt: new Date().toISOString(), document };
    const value = JSON.stringify(draft);
    const current = localStorage.getItem(this.key);
    if (mode !== 'overwrite' && current !== null && current !== this.baseline)
      throw new RecoveryConflict('Another tab changed the autosave. Autosave is paused here. Download this project to keep both copies, or replace the other tab’s autosave.');
    localStorage.setItem(this.key, value);
    this.baseline = value;
    return draft.savedAt;
  }
}
