import { useEffect, useState } from 'react';
const displayNumber = (value: number, min = -Infinity, max = Infinity) => { const rounded = Number(value.toPrecision(9)); return String(rounded >= min && rounded <= max ? rounded : value); };
export function PatternField({ label, value, onChange, min, max, step = 'any', disabled = false }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number | 'any'; disabled?: boolean }) {
  const [text, setText] = useState(displayNumber(value, min, max)), [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(displayNumber(value, min, max)); }, [value, focused, min, max]);
  return <label>{label}<input aria-label={label} type="number" step={step} min={min} max={max} required disabled={disabled} value={text} onFocus={() => { setFocused(true); setText(String(value)); }} onBlur={() => { setFocused(false); setText(displayNumber(value, min, max)); }} onChange={(e) => { setText(e.target.value); if (e.target.value.trim() && Number.isFinite(e.target.valueAsNumber)) onChange(e.target.valueAsNumber); }} /></label>;
}
