import { describe, expect, it } from 'vitest';
import { sliderKeyValue, sliderPosition, sliderRange, sliderValue, validRange } from '../src/editor/parameters';
import { EDITOR_METADATA_KEY, type EngineNode, type SliderRange } from '../src/editor/types';

describe('slider curves', () => {
  const ranges: SliderRange[] = [
    { min: -1, max: 1, step: 'any' },
    { min: 20, max: 20000, step: 'any', scale: 'logarithmic' },
    { min: 0, max: 20000, step: 'any', scale: 'logarithmic' },
    { min: 0, max: 2, step: 'any', scale: 'power' },
  ];
  it.each(ranges)('preserves endpoints, monotonicity and round trips for %o', range => {
    expect(sliderValue(0, range)).toBe(range.min);
    expect(sliderValue(1, range)).toBe(range.max);
    let previous = -Infinity;
    for (let i = 0; i <= 100; i++) {
      const value = sliderValue(i / 100, range);
      expect(value).toBeGreaterThan(previous);
      expect(sliderPosition(value, range)).toBeCloseTo(i / 100, 10);
      previous = value;
    }
    expect(sliderPosition(range.min - 1, range)).toBe(0);
    expect(sliderPosition(range.max + 1, range)).toBe(1);
  });
  it('gives equal frequency ratios equal travel and volume more room near zero', () => {
    const log = ranges[1];
    expect(sliderPosition(200, log) - sliderPosition(20, log)).toBeCloseTo(sliderPosition(2000, log) - sliderPosition(200, log));
    expect(sliderValue(.5, ranges[3])).toBe(.5);
    expect(sliderValue(.1, ranges[2])).toBeLessThan(20);
  });
  it('snaps in parameter units and validates log ranges', () => {
    expect(sliderValue(.4, { min: 0, max: 2, step: .25, scale: 'power' })).toBe(.25);
    expect(validRange({ min: -1, max: 20, step: 'any', scale: 'logarithmic' })).toBe(false);
    expect(validRange(ranges[2])).toBe(true);
    expect(validRange({ ...ranges[0], scale: 'unsupported' as SliderRange['scale'] })).toBe(false);
  });
  it('keeps keyboard editing moving through coarse steps and honors endpoints', () => {
    const range: SliderRange = { min: 0, max: 20000, step: 100, scale: 'logarithmic' };
    expect(sliderKeyValue(0, 'ArrowRight', range)).toBe(100);
    expect(sliderKeyValue(100, 'ArrowLeft', range)).toBe(0);
    expect(sliderKeyValue(0, 'Home', range)).toBe(0);
    expect(sliderKeyValue(0, 'End', range)).toBe(20000);
    expect(sliderKeyValue(20000, 'ArrowRight', range)).toBe(20000);
    expect(sliderKeyValue(5000, 'PageUp', range)).toBeGreaterThan(sliderKeyValue(5000, 'ArrowUp', range)!);
  });
  it('keeps old saved ranges linear and restores a saved curve on exposed inputs', () => {
    const node: EngineNode = { id: 'n', type: 'oscillator', parent: 'root', incarnation: '1', name: '', data: {}, metadata: {}, parameters: {} };
    const port = { id: 'frequency', kind: 'signal' as const };
    expect(sliderRange(node, port).scale).toBe('logarithmic');
    const old = { min: 0, max: 1000, step: 'any' as const };
    node.metadata[EDITOR_METADATA_KEY] = { sliders: { frequency: old } };
    expect(sliderRange(node, port)).toEqual(old);
    expect(sliderPosition(500, sliderRange(node, port))).toBe(.5);
    node.type = 'group';
    node.metadata[EDITOR_METADATA_KEY] = { sliders: { frequency: ranges[1] } };
    expect(sliderRange(node, port)).toEqual(ranges[1]);
  });
});
