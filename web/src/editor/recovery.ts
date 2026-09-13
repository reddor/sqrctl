import type { EngineDocument } from './types';

export interface RecoveryDraft { version: 1; savedAt: string; document: EngineDocument }
export const recoveryKey = (endpoint: string) => `sqrctl.recovery.v1:${endpoint}`;
export function readRecovery(endpoint: string): RecoveryDraft | null {
  const value = localStorage.getItem(recoveryKey(endpoint));
  if (!value) return null;
  const draft = JSON.parse(value) as RecoveryDraft;
  if (draft.version !== 1 || draft.document?.format !== 1 || !Array.isArray(draft.document.nodes) || !Array.isArray(draft.document.connections)) throw new Error('The recovery draft is not a valid patch.');
  return draft;
}
export function writeRecovery(endpoint: string, document: EngineDocument) {
  const draft: RecoveryDraft = { version: 1, savedAt: new Date().toISOString(), document };
  localStorage.setItem(recoveryKey(endpoint), JSON.stringify(draft));
  return draft.savedAt;
}
