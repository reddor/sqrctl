import { useRef, useState } from 'react';

type Draft = Record<string, unknown>;
// Negative IDs cannot collide with the store's positive pointer gesture IDs.
let editId = 0;
export function usePatternDraft(initial: () => Draft) {
  const [data, render] = useState(initial);
  const current = useRef(data), past = useRef<Draft[]>([]), future = useRef<Draft[]>([]);
  const batch = useRef<Draft | null>(null);
  const gesture = useRef(0), batchId = useRef<number | null>(null);
  const [, refresh] = useState(0);
  const equal = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);
  const display = (next: Draft) => { current.current = next; render(next); refresh(n => n + 1); };
  const begin = () => { if (!batch.current) { batch.current = current.current; batchId.current = --editId; } };
  const end = () => {
    if (batch.current && !equal(batch.current, current.current)) {
      past.current = [...past.current.slice(-99), batch.current]; future.current = [];
      refresh(n => n + 1);
    }
    batch.current = null;
    batchId.current = null;
  };
  return {
    data, begin, end, gesture: gesture.current,
    change(next: Draft) {
      if (equal(next, current.current)) return;
      gesture.current = batchId.current ?? --editId;
      if (!batch.current) { past.current = [...past.current.slice(-99), current.current]; future.current = []; }
      display(next);
    },
    reset(next: Draft) { past.current = []; future.current = []; batch.current = null; batchId.current = null; display(next); },
    undo() { end(); const previous = past.current.pop(); if (previous) { gesture.current = --editId; future.current.push(current.current); display(previous); } },
    redo() { end(); const next = future.current.pop(); if (next) { gesture.current = --editId; past.current.push(current.current); display(next); } },
    canUndo: past.current.length > 0 || !!batch.current && !equal(batch.current, data),
    canRedo: future.current.length > 0,
  };
}
