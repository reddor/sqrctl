import { useEffect, useMemo, useRef, useState } from 'react';
import { editLiveSlots, liveSelectionActions, occupiedSlots, slotKey, type Slot, type SlotTransfer } from '../editor/liveSlots';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';

export type SlotAction = 'Move' | 'Copy';
type Modifiers = { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };

export function useLiveSelection(lanes: EngineNode[], active: boolean) {
  const current = useEditor(s => s.document);
  const grid = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Slot[]>([]);
  const [multi, setMulti] = useState(false);
  const [transfer, setTransfer] = useState<SlotAction | null>(null);
  const anchor = useRef<Slot | null>(null);
  const occupied = useMemo(() => occupiedSlots(lanes), [lanes]);
  const filled = useMemo(() => new Set(occupied.map(slotKey)), [occupied]);
  const selected = useMemo(() => {
    if (!active) return [];
    if (!multi && picked.length === 1) return lanes.some(n => n.id === picked[0].nodeId) ? picked : [];
    return picked.every(s => filled.has(slotKey(s))) ? picked : [];
  }, [active, multi, picked, lanes, filled]);
  const keys = useMemo(() => new Set(selected.map(slotKey)), [selected]);
  const actions = useMemo(() => liveSelectionActions(lanes, selected), [lanes, selected]);
  useEffect(() => { setTransfer(null); }, [active, lanes]);
  useEffect(() => { if (!active) setMulti(false); }, [active]);
  useEffect(() => {
    if (active && picked.length && !selected.length) {
      setPicked([]);
      anchor.current = null;
    }
  }, [active, picked, selected]);

  const choose = (slots: Slot[]) => {
    setPicked(slots); setTransfer(null);
    anchor.current = slots[0] ?? null;
  };
  const clear = () => { choose([]); setMulti(false); };
  const selectRange = (start: Slot, end: Slot, base: Slot[] = []) => {
    const range = occupiedSlots(lanes, start, end);
    const keep = base.filter(s => filled.has(slotKey(s)));
    const included = new Set(keep.map(slotKey));
    choose([...keep, ...range.filter(s => !included.has(slotKey(s)))]);
    anchor.current = start;
  };
  const select = (slot: Slot, modifiers: Modifiers, origin?: Slot) => {
    const toggle = modifiers.ctrlKey || modifiers.metaKey;
    const start = anchor.current ?? origin;
    if (modifiers.shiftKey && start) {
      selectRange(start, slot, toggle ? selected : []);
    } else if (toggle || multi) {
      if (!filled.has(slotKey(slot))) return;
      const rest = selected.filter(s => filled.has(slotKey(s)) && slotKey(s) !== slotKey(slot));
      choose(keys.has(slotKey(slot)) ? rest : [...rest, slot]);
      anchor.current = slot;
    } else choose([slot]);
  };
  const edit = async (placement?: SlotTransfer) => {
    const result = placement ? (placement.copy ? 'Copy' : 'Move') : 'Clear';
    let next: Slot[] = [];
    const ok = await useEditor.getState().sequenceEdit(() => {
      if (useEditor.getState().document !== current) throw new Error('The Live grid changed. Please select the slots again.');
      const edit = editLiveSlots(lanes, selected, placement);
      next = edit.selection;
      return edit.operations;
    }, `${result} Live slots`);
    if (!ok) return;
    choose(next);
    // The destination or footer button disappears after an edit. Keep Undo
    // and arrow navigation available without requiring an extra click.
    requestAnimationFrame(() => {
      if (!grid.current || document.activeElement !== document.body) return;
      const target = grid.current.querySelector<HTMLButtonElement>('.live-slot.selected .clip-name');
      (target ?? grid.current).focus({ preventScroll: true });
    });
  };
  return { grid, selected, keys, actions, multi, setMulti, transfer, setTransfer, choose, select, selectRange, clear, edit,
    selectAll: () => choose(occupied), hasSlots: !!occupied.length };
}
export type LiveSelection = ReturnType<typeof useLiveSelection>;
