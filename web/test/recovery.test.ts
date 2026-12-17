import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDocument } from '../src/editor/documents';
import { RecoveryConflict, RecoverySlot, recoveryKey } from '../src/editor/recovery';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('local project recovery', () => {
  it('distinguishes independent saves with identical timestamps and revisions', () => {
    vi.useFakeTimers();
    const first = new RecoverySlot('local'), second = new RecoverySlot('local');
    const song = (title: string) => ({ ...emptyDocument(), data: { title } });
    first.write(song('Original'));
    expect(second.read()?.document.data.title).toBe('Original');
    first.write(song('Newer'));
    expect(() => second.write(song('Mine'))).toThrow(RecoveryConflict);
    expect(new RecoverySlot('local').read()?.document.data.title).toBe('Newer');
    second.write(song('Mine'), 'overwrite');
    second.write(song('Mine again'));
    expect(() => first.write(song('Stale'))).toThrow(RecoveryConflict);
    expect(new RecoverySlot('local').read()?.document.data.title).toBe('Mine again');
  });

  it('protects a save created during startup and isolates configured projects', () => {
    const pending = new RecoverySlot('local:one');
    expect(pending.read()).toBeNull();
    new RecoverySlot('local:one').write(emptyDocument());
    expect(() => pending.write(emptyDocument())).toThrow(RecoveryConflict);
    expect(() => new RecoverySlot('local:two').write(emptyDocument())).not.toThrow();
  });

  it('can replace an unreadable draft only if it has not changed since opening', () => {
    const slot = new RecoverySlot('local');
    localStorage.setItem(recoveryKey('local'), '{broken');
    expect(() => slot.read()).toThrow();
    localStorage.setItem(recoveryKey('local'), '{different');
    expect(() => slot.write(emptyDocument())).toThrow(RecoveryConflict);
    expect(() => slot.read()).toThrow();
    slot.write(emptyDocument());
    expect(slot.read()?.document).toEqual(emptyDocument());
  });
});
