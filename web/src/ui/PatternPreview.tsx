import type { EngineNode } from '../editor/types';
import { useEditor } from '../editor/store';
import { patternLoops, sequenceLength, sequenceNotes, type CurvePoint } from '../editor/patterns';
import { AutomationPreview } from './AutomationPreview';
import type { SpeechSyllable } from '../editor/speech';
import { bankFor } from '../editor/sequencing';

export function PatternPreview({ node }: { node: EngineNode }) {
  const automation = node.type === 'automation';
  const data = Array.isArray(node.data.patterns) ? bankFor(node).patterns[0] : node.data;
  if (!data) return <button className="pattern-preview nodrag nopan nowheel" title="Open Live to create a pattern"
    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
    onClick={e => { e.stopPropagation(); useEditor.getState().openPattern(node.id); }}>
    <span className="pattern-preview-caption">No patterns<strong>Open Live ↗</strong></span>
  </button>;
  const syllables = data.syllables as SpeechSyllable[] | undefined;
  const notes = automation ? [] : sequenceNotes(data);
  const length = automation ? Number(data.length) : sequenceLength(data);
  const loop = patternLoops(node.type, data);
  const low = Math.min(48, ...notes.map((n) => n.note)), high = Math.max(72, ...notes.map((n) => n.note));
  return <button className="pattern-preview nodrag nopan nowheel" aria-label={`Edit ${node.name || node.type}`} title="Open editor (or double-click the node)" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); useEditor.getState().openPattern(node.id); }}>
    {automation ? <AutomationPreview points={data.points as CurvePoint[]} length={length} linear={data.interpolation !== 'hold'} /> : <svg viewBox="0 0 300 90" role="img" aria-label={`Sequence preview: ${notes.length} notes over ${length} beats`}>
      {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M${10 + i * 70} 6V84`} className="curve-grid" />)}
      {notes.filter(n => n.beat < length).map((n, i) => <rect key={i} x={10 + n.beat / length * 280} y={76 - (n.note - low) / (high - low) * 66} width={Math.max(2, Math.min(n.duration, length - n.beat) / length * 280)} height={4} rx={1} fill="var(--midi)" opacity={.4 + .6 * n.velocity / 127} />)}
      {!notes.length && <text x="150" y="45" textAnchor="middle" fill="var(--text-dim)">Empty pattern</text>}
    </svg>}
    <span className="pattern-preview-caption"><span>{length} beats · {loop ? 'Loop' : 'Once'}{automation ? '' : ` · ${notes.length} notes`}{syllables && ` · ${syllables.length} syllables`}</span><strong>Edit ↗</strong></span>
  </button>;
}
