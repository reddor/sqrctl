import { bankFor, copyPattern, importPattern, type LaneAction, type PatternBank } from './sequencing';
import type { EngineNode } from './types';

export type Slot = { nodeId: string; row: number };
export type SlotTransfer = { anchor: Slot; target: Slot; copy: boolean };
export const slotKey = ({ nodeId, row }: Slot) => `${nodeId}:${row}`;

// A selection addresses placements. Two linked slots can be selected independently.
export function occupiedSlots(lanes: EngineNode[], start?: Slot, end?: Slot): Slot[] {
  const x1 = start ? lanes.findIndex(n => n.id === start.nodeId) : 0;
  const x2 = end ? lanes.findIndex(n => n.id === end.nodeId) : lanes.length - 1;
  if (x1 < 0 || x2 < 0) return [];
  const y1 = start?.row ?? 0, y2 = end?.row ?? 127;
  return lanes.slice(Math.min(x1, x2), Math.max(x1, x2) + 1).flatMap(node =>
    bankFor(node).slots.flatMap((id, row) => id && row >= Math.min(y1, y2) && row <= Math.max(y1, y2)
      ? [{ nodeId: node.id, row }] : []));
}

export function liveSelectionActions(lanes: EngineNode[], slots: Slot[]) {
  const banks = new Map(lanes.map(n => [n.id, bankFor(n)]));
  const actions = new Map<string, LaneAction>();
  let conflict = false;
  for (const { nodeId, row } of slots) {
    const bank = banks.get(nodeId);
    const pattern = bank?.patterns.find(p => p.id === bank.slots[row]);
    if (!pattern) continue;
    const previous = actions.get(nodeId);
    if (previous && previous.patternId !== pattern.id) conflict = true;
    actions.set(nodeId, { nodeId, patternId: pattern.id, loop: pattern.loop ?? true });
  }
  return { channels: [...actions.keys()], launch: conflict ? null : [...actions.values()] };
}

// Preview and commit use the same layout checks. Never clone pattern data
// or allocate new pattern IDs while the pointer moves.
export function previewLiveSlots(lanes: EngineNode[], slots: Slot[], { anchor, target, copy }: SlotTransfer) {
  const columns = new Map(lanes.map((node, i) => [node.id, i]));
  const from = columns.get(anchor.nodeId), to = columns.get(target.nodeId);
  const outside = { selection: [target], error: 'Keep the whole selection within the Live grid.' };
  if (from === undefined || to === undefined) return outside;
  const moving = new Set(copy ? [] : slots.map(slotKey));
  const selection: Slot[] = [];
  let error: string | null = null;
  for (const slot of slots) {
    const column = columns.get(slot.nodeId);
    const node = column === undefined ? undefined : lanes[column + to - from];
    const row = slot.row + target.row - anchor.row;
    if (column === undefined || !node || !Number.isInteger(row) || row < 0 || row >= 128) return outside;
    const source = lanes[column], dest = { nodeId: node.id, row }, bank = bankFor(node);
    if (source.type !== node.type) error ??= 'Each slot needs a channel of the same type.';
    else if (node.type === 'automation' && automationWidth(bankFor(source)) !== automationWidth(bank))
      error ??= 'Automation lanes must have matching channel widths.';
    else if (bank.slots[row] && !moving.has(slotKey(dest))) error ??= 'Choose an empty area. Another pattern is in the way.';
    selection.push(dest);
  }
  return { selection, error };
}
export const automationWidth = (bank: PatternBank) => bank.patterns[0]?.points?.[0]?.values.length ?? bank.idle?.length ?? 1;

// Build a single transaction against the final layout, so a group can move
// through its own old cells without swapping or overwriting unrelated slots.
export function editLiveSlots(lanes: EngineNode[], slots: Slot[], transfer?: SlotTransfer) {
  const { selection, error } = transfer ? previewLiveSlots(lanes, slots, transfer) : { selection: [], error: null };
  if (error) throw new Error(error);
  const nodes = new Map(lanes.map(n => [n.id, n]));
  const edited = new Map<string, PatternBank>();
  const edit = (node: EngineNode) => {
    let bank = edited.get(node.id);
    if (!bank) {
      const current = bankFor(node);
      bank = { ...current, slots: [...current.slots], patterns: [...current.patterns] };
      edited.set(node.id, bank);
    }
    return bank;
  };
  const entries = slots.map(({ nodeId, row }) => {
    const node = nodes.get(nodeId), bank = node && bankFor(node);
    const pattern = bank?.patterns.find(p => p.id === bank.slots[row]);
    if (!node || !pattern) throw new Error('A selected Live slot is no longer available.');
    if (!transfer?.copy) edit(node).slots[row] = null;
    return { node, pattern };
  });
  const copies = new Map<string, Map<string, string>>();
  selection.forEach(({ nodeId, row }, i) => {
    const { node, pattern } = entries[i], target = nodes.get(nodeId)!;
    const bank = edit(target);
    let id = pattern.id;
    if (transfer?.copy) {
      // Preserve links within a copied block, independently of the originals.
      const ids = copies.get(nodeId) ?? new Map<string, string>();
      id = ids.get(pattern.id) ?? copyPattern(bank, pattern);
      ids.set(pattern.id, id); copies.set(nodeId, ids);
    } else if (node.id !== nodeId) id = importPattern(bank, pattern);
    while (bank.slots.length <= row) bank.slots.push(null);
    bank.slots[row] = id;
  });
  const operations = [...edited].map(([id, data]) => ({ op: 'node.data' as const, id, data }));
  return { operations, selection };
}
