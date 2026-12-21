import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { consonants, equalInterval, legacyNotes, lyricOnsets, lyricText, moveLyricEdge, syllablesFromText, vowels, type SpeechSyllable } from '../editor/speech';
import { snapBeat, type PatternNote } from '../editor/patterns';
import { patternPosition } from '../editor/patternPosition';
import { useEditor } from '../editor/store';
import { PatternField } from './PatternField';
import { PatternPlayhead, PatternSource } from './PatternPlayhead';
import type { PianoView } from './SequencerEditor';
import './speech.css';

type Draft = Record<string, unknown>;
type Props = { data: Draft; change: (data: Draft) => void; disabled: boolean; view: PianoView; snap: number };

export function SpeechEditor({ data, change, disabled, view, snap }: Props) {
  const length = Number(data.length);
  const items = data.syllables as SpeechSyllable[], notes = data.notes as PatternNote[];
  const onsets = useMemo(() => lyricOnsets(notes, length), [notes, length]);
  const timeline = useRef<HTMLDivElement>(null);
  const [selected, select] = useState(0);
  const index = Math.min(selected, Math.max(items.length - 1, 0));
  const item = items[index];
  const phrase = lyricText(items);
  const [draft, setDraft] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const source = useContext(PatternSource);
  const beat = useEditor(s => source && patternPosition(source.node, source.patternId, s.engineStatus));
  const drag = useRef<{ items: SpeechSyllable[]; index: number; x: number; scale: number } | null>(null);
  const { start, span, pan } = view;
  useEffect(() => {
    if (follow && !drag.current && beat != null && (beat < start || beat >= start + span))
      pan(Math.floor(beat / span) * span);
  }, [beat, follow, start, span, pan]);
  const choose = (i: number) => {
    select(i);
    const at = items[i].beat;
    if (at < start || at >= start + span) {
      if (beat != null) setFollow(false);
      pan(Math.max(0, at - span / 4));
    }
  };
  const update = (syllables: SpeechSyllable[]) => change({ ...data, syllables });
  const edit = (values: Partial<SpeechSyllable>) => update(items.map((s, i) => i === index ? { ...s, ...values } : s));
  const align = (syllables: SpeechSyllable[]) => syllables.map((s, i) => ({ ...s, ...onsets[i] }));
  const setPhrase = () => {
    if (draft !== null && draft !== phrase) {
      let syllables = syllablesFromText(draft, items, length);
      if (syllables.length !== items.length && syllables.length === onsets.length) syllables = align(syllables);
      // A blank pattern should play immediately. Once notes exist, changing
      // the text never adds, moves or deletes a note.
      const seed = !notes.length && !items.length;
      change({ ...data, syllables, notes: seed ? legacyNotes(syllables) : notes });
      select(0); pan(0);
    }
    setDraft(null);
  };
  const split = () => {
    const half = item.duration / 2;
    const next = [...items];
    next.splice(index, 1, { ...item, duration: half }, { ...item, join: true, text: 'ah', phonemes: '', beat: item.beat + half, duration: half });
    update(next); select(index + 1);
  };
  const phoneRow = (title: string, phones: string[]) => <div className="speech-phones">
    <span>{title}</span>
    {phones.map(phone => <button key={phone} type="button" aria-label={'Append ' + phone}
      onClick={() => edit({ phonemes: [item.phonemes?.trim(), phone].filter(Boolean).join(' ') })}>{phone}</button>)}
  </div>;
  const sing = data.mode === 'sing', vibrato = Number(data.vibrato ?? 0);
  const pos = (at: number) => (at - start) / span * 100;
  const cancel = () => {
    if (drag.current && !disabled) update(drag.current.items);
    drag.current = null;
  };
  return <fieldset className="speech-editor" disabled={disabled}>
    <div className="speech-lane" style={{ paddingLeft: view.left + 1, paddingRight: view.right + 1 }}>
      <span>Lyrics</span>
      <div className="speech-timeline" ref={timeline} role="group" aria-label="Lyrics for all voices">
        {items.map((s, i) => {
          if (s.beat + s.duration <= start || s.beat >= start + span) return null;
          const active = beat != null && s.beat <= beat && s.beat + s.duration > beat;
          const left = Math.max(0, pos(s.beat)), right = pos(s.beat + s.duration);
          return <button type="button" key={i} aria-pressed={i === index} aria-current={active}
            title={s.text + ' · ' + (s.phonemes || 'Auto')} aria-label={'Syllable ' + (i + 1) + ' ' + s.text}
            style={{ left: left + '%', width: Math.max(0, right - left) + '%' }}
            onClick={() => select(i)} onKeyDown={e => {
              if (e.key === 'Escape' && drag.current) { e.stopPropagation(); cancel(); }
            }}>
            <b>{s.text}</b><small>{s.phonemes || 'Auto'}</small>
            <span className="speech-edge" title="Drag to retime lyrics" onPointerDown={e => {
              if (disabled || e.button !== 0 || drag.current) return;
              select(i);
              const scale = span / timeline.current!.clientWidth;
              drag.current = { items, index: i, x: e.clientX, scale };
              e.currentTarget.setPointerCapture(e.pointerId);
            }} onPointerMove={e => {
              const d = drag.current;
              if (!d || disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const s = d.items[d.index];
              const edge = snapBeat(s.beat + s.duration + (e.clientX - d.x) * d.scale, snap);
              update(moveLyricEdge(d.items, d.index, edge, length));
            }} onPointerUp={() => { drag.current = null; }} onPointerCancel={cancel} onLostPointerCapture={cancel} />
          </button>;
        })}
        {!items.length && <span>Enter lyrics below to start.</span>}
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <PatternPlayhead x={v => pos(v) * 10} top={0} bottom={100} />
        </svg>
      </div>
    </div>
    <div className="speech-phrase">
      <label className="speech-text">Shared lyrics · all voices<textarea aria-label="Phrase" rows={1}
        placeholder="Type a phrase or split syl-la-bles" value={draft ?? phrase}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); setPhrase(); }
          if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); }
          if (draft !== null && (e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) e.stopPropagation();
        }} onBlur={setPhrase} /></label>
      <button type="button" onClick={setPhrase}>Set phrase</button>
      <div className="speech-mode" role="group" aria-label="Delivery">
        <button type="button" aria-pressed={!sing} onClick={() => change({ ...data, mode: 'speak' })}>Speak</button>
        <button type="button" aria-pressed={sing} onClick={() => change({ ...data, mode: 'sing' })}>Sing</button>
      </div>
      {sing && <label>Vibrato · {Math.round(vibrato * 100)}%
        <input type="range" min={0} max={1} step={.01} aria-label="Vibrato" value={vibrato}
          onChange={e => change({ ...data, vibrato: e.target.valueAsNumber })} />
      </label>}
      <label className="pattern-check"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} />Follow</label>
    </div>
    <div className="speech-actions">
      <span className="speech-hint">{!notes.length && items.length ? 'Draw notes in the roll to hear the lyrics.' :
        'Use hyphens to split syllables. Drag a lyric edge to adjust timing.'}</span>
      <button type="button" disabled={!items.length} title="Distribute all lyrics evenly without moving notes"
        onClick={() => update(items.map((s, i) => ({ ...s, ...equalInterval(length, i, items.length) })))}>Space evenly</button>
      <button type="button" disabled={!items.length || onsets.length !== items.length}
        title={`Match ${items.length} syllables to ${onsets.length} distinct note starts. Counts must match.`}
        onClick={() => update(align(items))}>Align to notes</button>
    </div>
    {item && <>
      <div className="speech-fields" key={index}>
        <div className="speech-step">
          <button type="button" aria-label="Previous syllable" disabled={!index} onClick={() => choose(index - 1)}>←</button>
          <span>{index + 1} / {items.length}</span>
          <button type="button" aria-label="Next syllable" disabled={index >= items.length - 1} onClick={() => choose(index + 1)}>→</button>
        </div>
        <label>Syllable<input aria-label="Syllable text" value={item.text} maxLength={128}
          onChange={e => edit({ text: e.target.value, phonemes: '' })} /></label>
        <label className="speech-pronunciation">Phonemes<input aria-label="Phonemes" placeholder="Auto" value={item.phonemes ?? ''} maxLength={128}
          onChange={e => edit({ phonemes: e.target.value.toUpperCase() })} /></label>
        <button type="button" disabled={!item.phonemes} onClick={() => edit({ phonemes: '' })}>Auto</button>
        <PatternField label="Beat" value={item.beat} min={0} max={length} onChange={beat => edit({ beat })} />
        <PatternField label="Duration" value={item.duration} min={0} max={length} onChange={duration => edit({ duration })} />
        {(['stress', 'articulation'] as const).map(key => {
          const value = item[key] ?? (key === 'stress' ? .65 : .5), label = key === 'stress' ? 'Stress' : 'Articulation';
          return <label className="speech-expression" key={key}>{label} · {Math.round(value * 100)}%
            <input type="range" min={0} max={1} step={.01} aria-label={label} value={value}
              onChange={e => edit({ [key]: e.target.valueAsNumber })} />
          </label>;
        })}
        <button type="button" disabled={items.length >= 1024} onClick={split}>Split</button>
        <button type="button" title="Leave a lyric rest" onClick={() => {
          const next = items.filter((_, i) => i !== index);
          if (!item.join && next[index]?.join) next[index] = { ...next[index], join: false };
          update(next);
        }}>Remove</button>
      </div>
      <details className="speech-sounds">
        <summary>Phoneme palette</summary>
        {phoneRow('Vowels', vowels)}
        {phoneRow('Consonants', consonants)}
      </details>
    </>}
  </fieldset>;
}
