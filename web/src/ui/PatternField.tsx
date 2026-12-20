import { useEffect, useRef, useState } from 'react';
const displayNumber = (value: number, min = -Infinity, max = Infinity) => { const rounded = Number(value.toPrecision(9)); return String(rounded >= min && rounded <= max ? rounded : value); };
export function PatternField({ label, value, onChange, min, max, step = 'any', disabled = false, commitOnBlur = false }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number | 'any'; disabled?: boolean; commitOnBlur?: boolean }) {
  const [text, setText] = useState(displayNumber(value, min, max)), [focused, setFocused] = useState(false);
  const emitted = useRef(value);
  useEffect(() => { if (!focused || value !== emitted.current) setText(focused ? String(value) : displayNumber(value, min, max)); emitted.current = value; }, [value, focused, min, max]);
  return <label>{label}<input aria-label={label} type="number" step={step} min={min} max={max} required disabled={disabled} value={text}
    onFocus={() => { setFocused(true); setText(String(value)); }}
    onKeyDown={e => {
      if (!commitOnBlur) return;
      if (e.key === 'Escape') e.currentTarget.value = String(value);
      if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
    }}
    onBlur={e => {
      if (commitOnBlur && e.target.validity.valid && e.target.valueAsNumber !== value) onChange(e.target.valueAsNumber);
      setFocused(false); setText(displayNumber(value, min, max));
    }}
    onChange={e => {
      setText(e.target.value);
      if (!commitOnBlur && e.target.value.trim() && Number.isFinite(e.target.valueAsNumber)) {
        emitted.current = e.target.valueAsNumber;
        onChange(e.target.valueAsNumber);
      }
    }} /></label>;
}
