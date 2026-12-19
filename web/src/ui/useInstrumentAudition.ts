import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SoundPreview } from '../core/transport';
import { canAudition, chainOperations, type SignalChain } from '../editor/signalChain';
import { useEditor } from '../editor/store';
import type { Operation } from '../editor/types';
import type { Preset } from '../presets/model';
import { usePresetLibrary } from '../presets/store';
import { filterSounds, soundOptions, type SoundFilter, type SoundOption } from './soundOptions';

type Candidate = { key: string; preset: Preset; operations: Operation[] };
const all = { query: '', category: '' };

export function useInstrumentAudition(chain: SignalChain, locked: boolean, keep: (candidate: Candidate) => Promise<void>) {
  const doc = useEditor(s => s.document)!, types = useEditor(s => s.types);
  const local = useEditor(s => s.localAudio), supported = useEditor(s => s.presetsSupported);
  const entries = usePresetLibrary(s => s.entries);
  const step = chain.steps[0];
  const available = local && supported && canAudition(doc, step);
  const options = useMemo(() => available
    ? soundOptions({ kind: 'audition', step }, step.node.parent, doc, types, entries, supported, true) : [],
  [available, step, doc, types, entries, supported]);
  const [filter, setFilter] = useState<SoundFilter>(all);
  const results = useMemo(() => filterSounds(options, filter), [options, filter]);
  const [enabled, setEnabled] = useState(false);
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
    setEnabled(false); setCandidate(undefined); setOriginal(false); setBusy(false);
  }, [reset]);
  useEffect(() => {
    cancel();
    return reset;
  }, [doc.revision, step?.node.id, locked, available, cancel, reset]);
  useEffect(() => { if (available) void usePresetLibrary.getState().refresh(); }, [available]);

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
  const choose = (option: SoundOption) => {
    if (locked || !available || typeof option.item === 'string') return;
    try {
      const preset = option.item;
      const operations = chainOperations(doc, types, chain, { kind: 'replace', index: 0, preset }, supported);
      setEnabled(true); setOriginal(false);
      setCandidate({ key: option.key, preset, operations });
      void play({ kind: 'load', revision: doc.revision, operations });
    } catch (error) { useEditor.getState().reportError(error); }
  };
  const cycle = (direction: number, quick = false) => {
    const saved = step.node.metadata['org.sqrctl.preset'] as { id?: string } | undefined;
    const current = (o: SoundOption) => candidate ? o.key === candidate.key :
      typeof o.item !== 'string' && o.item.id === saved?.id;
    let list = results.visible;
    // Outside the picker, an empty search or an exact match for the current
    // instrument would otherwise leave both arrows with nowhere to go.
    if (quick && (!list.length || (list.length === 1 && current(list[0])))) {
      const broader = { ...filter, query: '' };
      list = filterSounds(options, broader).visible;
      if (list.length > 1) setFilter(broader);
      else { setFilter(all); list = options; }
    }
    if (!list.length) return;
    const index = list.findIndex(current);
    const next = index < 0 ? (direction < 0 ? list.length - 1 : 0) : (index + direction + list.length) % list.length;
    choose(list[next]);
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
  return { available, enabled, begin: () => setEnabled(true), cancel, filter, setFilter, results,
    hasOptions: !!options.length, choose, cycle, candidate, compare, original, busy, commit };
}
export type InstrumentAudition = ReturnType<typeof useInstrumentAudition>;
