import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SoundPreview } from '../core/transport';
import { canAudition, chainOperations, presetRole, type ChainEdit, type SignalChain } from '../editor/signalChain';
import { useEditor } from '../editor/store';
import type { Operation } from '../editor/types';
import { usePresetLibrary } from '../presets/store';
import { filterSounds, soundOptions, type SoundFilter, type SoundOption } from './soundOptions';

type Role = 'instrument' | 'effect';
interface Target {
  key: string; kind: 'replace' | 'insert'; index: number; role: Role; label: string; options: SoundOption[];
}
type Candidate = { key: string; title: string; edit: ChainEdit; operations: Operation[] };
const all: SoundFilter = { query: '', category: '' };

export function usePresetAudition(chain: SignalChain, wire: number | undefined, locked: boolean,
  keep: (candidate: Candidate) => Promise<void>) {
  const doc = useEditor(s => s.document)!, types = useEditor(s => s.types);
  const local = useEditor(s => s.localAudio), supported = useEditor(s => s.presetsSupported);
  const entries = usePresetLibrary(s => s.entries);
  const { steps } = chain;
  const available = local && supported && !!steps.length;
  // Classify once per library change so that every effect card doesn't
  // recheck the full instrument library on each parameter edit.
  const library = useMemo(() => {
    const groups: Record<Role, typeof entries> = { instrument: [], effect: [] };
    for (const entry of entries) {
      const role = presetRole(entry.preset);
      if (role) groups[role].push(entry);
    }
    return groups;
  }, [entries]);
  const cards = useMemo(() => steps.map((step, index): Target | undefined => {
    if (!available || step.role === 'output' || !canAudition(doc, step)) return;
    const name = step.node.name || step.node.type;
    return { key: 'card-' + index, kind: 'replace', index, role: step.role,
      label: (index ? 'Effect ' + index : 'Instrument') + ' · ' + name,
      options: soundOptions({ kind: 'audition', step }, step.node.parent, doc, types, library[step.role], supported, true) };
  }), [available, steps, doc, types, library, supported]);
  const targets = useMemo(() => {
    const list = wire === undefined ? cards.filter((card): card is Target => !!card) : [];
    const index = wire ?? steps.length - 2;
    const after = steps[index];
    if (available && after?.next && (wire !== undefined || steps.at(-1)?.role === 'output')) {
      list.push({ key: 'wire-' + index, kind: 'insert', index, role: 'effect',
        label: '＋ Effect after ' + (after.node.name || after.node.type),
        options: soundOptions({ kind: 'insert' }, after.node.parent, doc, types, library.effect, supported, true) });
    }
    return list;
  }, [wire, cards, steps, available, doc, types, library, supported]);
  const [selected, setSelected] = useState<string>();
  const target = targets.find(t => t.key === selected);
  const [filters, setFilters] = useState({ instrument: all, effect: all });
  const filter = target ? filters[target.role] : all;
  const setFilter = (value: SoundFilter, role = target?.role) => {
    if (role) setFilters(old => ({ ...old, [role]: value }));
  };
  const results = useMemo(() => filterSounds(target?.options ?? [], filter), [target, filter]);
  const [candidate, setCandidate] = useState<Candidate>();
  const [original, setOriginal] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const active = useRef(false);
  const reset = useCallback(() => {
    ++request.current;
    if (!active.current) return;
    active.current = false;
    const editor = useEditor.getState();
    void editor.previewSound({ kind: 'cancel' }).catch(editor.reportError);
  }, []);
  const cancel = useCallback(() => {
    reset();
    setSelected(undefined); setCandidate(undefined); setOriginal(false); setBusy(false);
  }, [reset]);
  useEffect(() => {
    cancel();
    return reset;
  }, [doc.revision, locked, available, cancel, reset]);
  useEffect(() => { if (available) void usePresetLibrary.getState().refresh(); }, [available]);

  const begin = (initial?: SoundFilter) => {
    const name = initial?.query.trim().toLowerCase();
    const exact = name ? targets.find(t => t.options.some(o =>
      (!initial?.favoritesOnly || o.favorite) && (!initial?.category || initial.category === o.category) && o.name.toLowerCase() === name)) : undefined;
    const next = exact ?? (initial && targets.find(t => filterSounds(t.options, initial).visible.length)) ?? targets[0];
    if (!next) return;
    if (initial) setFilter(initial, next.role);
    setSelected(next.key);
  };
  const changeTarget = (key: string) => {
    // A card change discards the previous trial, never layering two edits.
    cancel();
    setSelected(key);
  };
  // The host serializes plan installs. Only the most recent response can
  // enable Keep or report an error, even if the user browses very quickly.
  const play = async (action: SoundPreview) => {
    const id = ++request.current;
    active.current = true;
    setBusy(true);
    try { await useEditor.getState().previewSound(action); }
    catch (error) {
      if (id !== request.current) return;
      cancel();
      useEditor.getState().reportError(error);
    } finally { if (id === request.current) setBusy(false); }
  };
  const choose = (option: SoundOption, destination = target) => {
    if (locked || !destination || typeof option.item === 'string') return;
    try {
      const { index, kind } = destination;
      const edit: ChainEdit = kind === 'insert' ? { kind, index, item: option.item } : { kind, index, preset: option.item };
      const operations = chainOperations(doc, types, chain, edit, supported);
      setSelected(destination.key); setOriginal(false);
      setCandidate({ key: option.key, title: option.name, edit, operations });
      void play({ kind: 'load', revision: doc.revision, operations });
    } catch (error) { useEditor.getState().reportError(error); }
  };
  const cycle = (direction: number, card?: number) => {
    const destination = card === undefined ? target : cards[card];
    if (!destination) return;
    const { index, role, options } = destination;
    const saved = destination.kind === 'replace' ?
      steps[index].node.metadata['org.sqrctl.preset'] as { id?: string } | undefined : undefined;
    const current = (o: SoundOption) => destination === target && candidate ? o.key === candidate.key :
      typeof o.item !== 'string' && o.item.id === saved?.id;
    let list = destination === target ? results.visible : filterSounds(options, filters[role]).visible;
    // Outside the picker, an empty search or an exact match for the current
    // preset would otherwise leave both arrows with nowhere to go.
    if (card !== undefined && (!list.length || (list.length === 1 && current(list[0])))) {
      const broader = { ...filters[role], query: '' };
      list = filterSounds(options, broader).visible;
      if (list.length > 1) setFilter(broader, role);
      else { setFilter(all, role); list = options; }
    }
    if (!list.length) return;
    const position = list.findIndex(current);
    const next = position < 0 ? (direction < 0 ? list.length - 1 : 0) : (position + direction + list.length) % list.length;
    choose(list[next], destination);
  };
  const compare = (held: boolean) => {
    if (!active.current || !candidate || original === held) return;
    setOriginal(held);
    void play({ kind: held ? 'original' : 'candidate' });
  };
  const commit = async () => {
    if (locked || busy || original || !candidate || !active.current) return;
    try { await keep(candidate); }
    finally { cancel(); }
  };
  return { cards, targets, target, enabled: !!target, begin, changeTarget, cancel, filter, setFilter, results,
    choose, cycle, candidate, compare, original, busy, commit };
}
export type PresetAudition = ReturnType<typeof usePresetAudition>;
