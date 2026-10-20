import { controllerDelta, type ControllerBinding } from '../core/controllers';
import { descriptorFor } from './ports';
import { editSliderValues, sliderPosition, sliderRange, sliderValue } from './parameters';
import type { EngineDocument, EngineNode, NodeTypeDescriptor, PortDescriptor } from './types';

export function controllerParameters(document: EngineDocument | null, selected: string | null, types: Map<string, NodeTypeDescriptor>) {
  const node = document?.nodes.find(n => n.id === selected);
  if (!document || !node) return [];
  return (descriptorFor(document, node, types)?.inputs ?? [])
    .filter(p => p.kind === 'signal' && p.id !== 'in').slice(0, 8)
    .map(port => ({ node, port, connected: document.connections.some(c => c.to === node.id && c.input === port.id) }));
}

export function controllerParameterValues(node: EngineNode, port: PortDescriptor, values: number[], value: number, mode: ControllerBinding['mode']) {
  const range = sliderRange(node, port);
  let next: number;
  if (mode === 'absolute') next = sliderValue(value / 127, range);
  else {
    const delta = controllerDelta(value, mode);
    if (!delta) return values;
    next = sliderValue(sliderPosition(values[0], range) + delta / 127, range);
    if (range.step !== 'any' && (next - values[0]) * delta <= 0) next = values[0] + Math.sign(delta) * range.step;
  }
  return editSliderValues(values, next, 0, false, false, range);
}
