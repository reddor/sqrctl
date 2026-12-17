import { Fragment, memo, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { mixerChannels, mixerName } from '../editor/mixer';
import { canMove, canReplace, chainOperations, presetRole, signalChain,
  type ChainChoice, type ChainEdit, type ChainStep } from '../editor/signalChain';
import { hasPendingRecording, useEditor } from '../editor/store';
import type { EngineDocument, EngineNode } from '../editor/types';
import { readPreset } from '../presets/model';
import { ParameterSliders } from './ParameterControl';
import { SoundPicker } from './SoundPicker';
import type { SoundItem } from './soundOptions';
import './signalChain.css';

const PRESET = 'application/sqrctl-preset';
const EFFECT = 'application/sqrctl-chain-effect';
type Source = { item: SoundItem } | { effect: number };
type Shelf = { kind: 'presets' | 'parallel' } | { kind: 'insert'; index: number } | { kind: 'actions'; index: number };
const title = (node: EngineNode) => node.name || node.type;

function Parameters({ step }: { step: ChainStep }) {
  const { node, inputs, linked } = step;
  const toggle = (id: string) => node.type === 'mixer.channel' && (id === 'mute' || id === 'solo');
  return <>
    <div className="chain-controls">
      {inputs.filter(p => !toggle(p.id)).map(port => <div key={port.id} className="chain-input">
        <span title={port.label ?? port.id}>{port.label ?? port.id}</span>
        <ParameterSliders vertical node={node} port={port} />
      </div>)}
      {!inputs.length && <span className="muted">No free inputs</span>}
    </div>
    {inputs.some(p => toggle(p.id)) && <div className="chain-switches">{inputs.filter(p => toggle(p.id)).map(port => {
      const active = (node.parameters[port.id]?.[0] ?? 0) >= .5;
      return <button key={port.id} aria-pressed={active} onClick={() => void useEditor.getState().setParameter(node.id, port.id, [active ? 0 : 1])}>{port.id}</button>;
    })}</div>}
    {!!linked.length && <small className="chain-linked" title={linked.join(', ')}>Linked · {linked.join(', ')}</small>}
  </>;
}

function dropEdit(steps: ChainStep[], source: Source, index: number, wire: boolean): ChainEdit | undefined {
  if ('effect' in source) {
    const to = wire && source.effect > index ? index + 1 : index;
    if (canMove(steps, source.effect, to)) return { kind: 'move', from: source.effect, to };
  } else if (wire) {
    if (typeof source.item === 'string' || presetRole(source.item) === 'effect') return { kind: 'insert', index, item: source.item };
  } else if (typeof source.item !== 'string' && canReplace(steps[index], source.item)) {
    return { kind: 'replace', index, preset: source.item };
  }
}

export const SignalChainEditor = memo(function SignalChainEditor({ lane, locked, onSelectLane }: {
  lane: string; locked: boolean; onSelectLane: (id: string | null) => void;
}) {
  const doc = useEditor(s => s.document)!, types = useEditor(s => s.types);
  const [choice, setChoice] = useState<ChainChoice>({});
  const chain = useMemo(() => signalChain(doc, types, lane, choice), [doc, types, lane, choice]);
  const { steps, instruments } = chain;
  const [shelf, setShelf] = useState<(Shelf & { trigger: HTMLElement }) | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const recording = useEditor(hasPendingRecording);
  const disabled = pending || locked || recording;
  const row = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const laneNode = doc.nodes.find(n => n.id === lane)!;
  const last = steps.at(-1), append = steps.length - 2;
  const mixer = last?.node.type === 'mixer.channel';
  const pathKey = JSON.stringify(steps.map(s => [s.node.id, s.node.incarnation, s.next?.id]));
  const clear = () => { setSource(null); setHover(null); setShelf(null); };
  useEffect(() => { clear(); }, [pathKey, locked]);

  const apply = async (edit: ChainEdit) => {
    if (disabled) return;
    setPending(true);
    let reveal: string | undefined;
    const rerouted = new Map<string, string>();
    const ok = await useEditor.getState().sequenceEdit(() => {
      const s = useEditor.getState();
      if (hasPendingRecording(s)) throw new Error('Finish recording before editing routing.');
      const ops = chainOperations(s.document!, s.types, chain, edit, s.presetsSupported);
      // The copied preset may have many children. Only its root is on this canvas.
      for (const op of ops) {
        if (op.op === 'node.create' && op.parent === steps[0].node.parent) reveal = op.id;
        if (op.op === 'connect' && steps.some(s => s.node.id === op.from && s.branches.length > 1)) rerouted.set(op.from, op.to);
      }
      if (edit.kind === 'move') reveal = steps[edit.from].node.id;
      return ops;
    }, ({ insert: 'Insert effect', replace: 'Replace sound', move: 'Reorder effects', remove: 'Remove effect',
      parallel: 'Add parallel instrument', route: 'Route instrument' })[edit.kind]);
    setPending(false);
    if (!ok) return;
    clear();
    if (reveal && (edit.kind === 'parallel' || (edit.kind === 'replace' && !edit.index))) setChoice({ ...choice, instrument: reveal });
    // Wire IDs follow their destinations, so a change immediately after a fork
    // can otherwise switch the strip to a different branch.
    if (rerouted.size) {
      const branches = { ...choice.branches };
      for (const [from, to] of rerouted) {
        const edge = useEditor.getState().document?.connections.find(e => e.from === from && e.to === to && e.input === 'in');
        if (edge) branches[from] = edge.id;
      }
      setChoice({ ...choice, branches });
    }
    if (reveal) requestAnimationFrame(() => {
      const card = [...(row.current?.querySelectorAll<HTMLElement>('[data-chain-node]') ?? [])].find(el => el.dataset.chainNode === reveal);
      card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  };
  const open = (next: Shelf, trigger: HTMLElement) => {
    if (trigger === shelf?.trigger && next.kind === shelf.kind) return clear();
    setShelf({ ...next, trigger });
    setSource(null);
  };
  const closePicker = () => { shelf?.trigger.focus({ preventScroll: true }); clear(); };
  const choose = (item: SoundItem) => {
    if (shelf?.kind === 'insert') void apply({ kind: 'insert', index: shelf.index, item });
    else if (shelf?.kind === 'parallel' && typeof item !== 'string') void apply({ kind: 'parallel', preset: item });
    else {
      setShelf(null);
      setSource({ item });
      shelf?.trigger.focus({ preventScroll: true });
    }
  };
  const actions = (index: number, trigger: HTMLElement) => {
    const step = steps[index];
    if (!step) return null;
    return <>
      <strong>{title(step.node)}</strong>
      {step.role === 'instrument' && mixer && !step.shared &&
        <button onClick={() => open({ kind: 'parallel' }, trigger)}>＋ Parallel instrument</button>}
      {step.role === 'effect' && !step.shared && <>
        <button disabled={!canMove(steps, index, index - 1)} onClick={() => void apply({ kind: 'move', from: index, to: index - 1 })}>← Earlier</button>
        <button disabled={!canMove(steps, index, index + 1)} onClick={() => void apply({ kind: 'move', from: index, to: index + 1 })}>Later →</button>
        <button disabled={!step.next || !!step.linked.length} onClick={() => void apply({ kind: 'remove', index })}>Remove &amp; reconnect</button>
      </>}
      <button onClick={() => revealInPatch(step.node)}>Show in Patch</button>
    </>;
  };
  const revealInPatch = (node: EngineNode) => {
    const s = useEditor.getState();
    s.navigateToGroup(node.parent); s.select(node.id); s.setWorkspace('patch');
  };
  const target = (index: number, wire: boolean) => {
    const key = (wire ? 'wire' : 'node') + index;
    const edit = source && dropEdit(steps, source, index, wire);
    const intent = edit?.kind === 'insert' ? 'Insert' : edit?.kind === 'move' ? 'Move' : edit ? 'Replace' : undefined;
    return {
      'data-intent': disabled ? undefined : intent,
      'data-over': hover === key || undefined,
      onDragOver: (e: DragEvent) => {
        if (disabled || (!edit && (source || !e.dataTransfer.types.includes(PRESET)))) return;
        e.preventDefault(); e.dataTransfer.dropEffect = edit?.kind === 'move' ? 'move' : 'copy'; setHover(key);
      },
      onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null); },
      onDrop: (e: DragEvent) => {
        e.preventDefault(); setHover(null); setSource(null);
        if (disabled) return;
        try {
          const dragged = source ?? { item: readPreset(JSON.parse(e.dataTransfer.getData(PRESET))) };
          const op = dropEdit(steps, dragged, index, wire);
          if (op) void apply(op);
        } catch (error) { useEditor.getState().reportError(error); }
      },
      onClick: (e: MouseEvent<HTMLElement>) => {
        if (edit) void apply(edit);
        else if (wire && !source) open({ kind: 'insert', index }, e.currentTarget);
      },
    };
  };
  const endDrag = () => { setSource(null); setHover(null); };
  return <fieldset className="sound-strip" disabled={pending || locked} aria-label="Signal chain"
    onKeyDown={e => { if (e.key === 'Escape') clear(); }}>
    <div className="chain-heading" ref={heading}>
      <strong>{title(laneNode)}</strong>
      {instruments.length > 1 && <select aria-label="Instrument path" value={steps[0].node.id}
        onChange={e => setChoice({ instrument: e.target.value })}>
        {instruments.map((n, i) => <option value={n.id} key={n.id}>{title(n)} · {i + 1}/{instruments.length}</option>)}
      </select>}
      <small>All patterns</small>
      <span className="chain-space" />
      {steps.length > 0 && <>
        {!shelf && source && 'item' in source && <button className="chain-chosen" aria-label="Cancel preset" onClick={clear}>
          {typeof source.item === 'string' ? source.item : source.item.title} ×
        </button>}
        <button disabled={disabled} aria-haspopup="dialog" aria-expanded={shelf?.kind === 'presets'}
          onClick={e => open({ kind: 'presets' }, e.currentTarget)}>Presets</button>
        <button disabled={disabled || append < 0 || last?.role !== 'output'} title="Insert before the output" aria-haspopup="dialog"
          onClick={e => open({ kind: 'insert', index: append }, e.currentTarget)}>＋ Effect</button>
      </>}
      <button aria-label="Close signal chain" onClick={() => onSelectLane(null)}>⌄</button>
    </div>
    {shelf && !disabled && steps.length > 0 && (shelf.kind !== 'insert' || steps[shelf.index]?.next) && (shelf.kind === 'actions' ?
      <div className="chain-shelf">{actions(shelf.index, shelf.trigger)}<button onClick={clear}>Cancel</button></div> :
      <SoundPicker key={shelf.kind} anchor={heading.current!} trigger={shelf.trigger} parent={steps[0].node.parent}
        title={shelf.kind === 'insert' ? 'After ' + title(steps[shelf.index].node) : shelf.kind === 'parallel' ? 'Parallel instrument' : 'Presets'}
        target={shelf.kind === 'presets' ? { kind: 'presets', steps } : { kind: shelf.kind }}
        choose={choose} close={closePicker}
        drag={shelf.kind === 'parallel' ? undefined : item => item ? setSource({ item }) : endDrag()} />)}
    <div className="chain-track" ref={row}>
      {!steps.length && <div className="chain-empty">No instrument on this MIDI path. <button onClick={() => revealInPatch(laneNode)}>Show in Patch</button></div>}
      {steps.map((step, index) => {
        const { node, role, next, branches } = step;
        const move = role === 'effect' && !disabled && !!next && !step.shared;
        const drop = target(index, false);
        return <Fragment key={node.id}>
          <section className={`chain-card chain-${role}`} data-chain-node={node.id} aria-label={title(node)} {...drop}>
            <div className="chain-caption" draggable={move} onDragEnd={endDrag} onDragStart={e => {
              if (!move) return;
              e.dataTransfer.setData(EFFECT, node.id); e.dataTransfer.effectAllowed = 'move'; setSource({ effect: index });
            }}>
              {node.type === 'mixer.channel' ? <ChannelPicker doc={doc} node={node} disabled={disabled} change={channel => void apply({ kind: 'route', channel })} /> :
                <strong title={title(node)}>{title(node)}</strong>}
              {step.shared && <small>Shared</small>}
              {branches.length > 1 && <select aria-label={`Output path of ${title(node)}`} value={next?.id}
                onChange={e => setChoice({ ...choice, branches: { ...choice.branches, [node.id]: e.target.value } })}>
                {branches.map(e => <option key={e.id} value={e.id}>⑂ {title(doc.nodes.find(n => n.id === e.to)!)}</option>)}
              </select>}
              {role !== 'output' && <button disabled={disabled} aria-label={`${title(node)} actions`} onClick={e => { e.stopPropagation(); open({ kind: 'actions', index }, e.currentTarget); }}>⋯</button>}
            </div>
            <Parameters step={step} />
            {drop['data-intent'] && <button className="chain-replace">{drop['data-intent']}</button>}
          </section>
          {next && <button className="chain-wire" aria-haspopup="dialog" aria-label={`Insert effect after ${title(node)}`} disabled={disabled}
            {...target(index, true)}><span>+</span></button>}
        </Fragment>;
      })}
    </div>
  </fieldset>;
});

function ChannelPicker({ doc, node, change, disabled }: { doc: EngineDocument; node: EngineNode; change: (id: string) => void; disabled: boolean }) {
  const channels = mixerChannels(doc);
  return <select value={node.id} disabled={disabled} onChange={e => change(e.target.value)} aria-label="Mixer destination">
    {channels.map((n, i) => n.parent === node.parent &&
      <option key={n.id} value={n.id}>{i + 1} · {mixerName(doc, n)}</option>)}
  </select>;
}
