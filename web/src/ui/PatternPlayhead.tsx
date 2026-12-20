import { createContext, useContext } from 'react';
import { patternPosition } from '../editor/patternPosition';
import { useEditor } from '../editor/store';
import type { EngineNode } from '../editor/types';

export const PatternSource = createContext<{ node: EngineNode; patternId: string | null } | null>(null);

// Only the markers need clock ticks. The edit cursor stays at the paste position.
export function PatternPlayhead({ x, top, bottom, overview = false }: {
  x: (beat: number) => number;
  top: number;
  bottom: number;
  overview?: boolean;
}) {
  const source = useContext(PatternSource);
  const beat = useEditor(s => source && patternPosition(source.node, source.patternId, s.engineStatus));
  if (beat == null) return null;
  const at = x(beat);
  return <g className="pattern-playhead" data-position={beat} aria-hidden="true">
    <path className="preview-marker" d={`M${at} ${top}V${bottom}`} vectorEffect="non-scaling-stroke" />
    {!overview && <path d={`M${at - 5} ${top}h10l-5 7Z`} />}
  </g>;
}
