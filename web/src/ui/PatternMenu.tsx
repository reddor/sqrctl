import { useEffect, useRef, type ReactNode } from 'react';

export function PatternMenu({ label, title, children, wide = false }: { label: string; title: ReactNode; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) ref.current?.removeAttribute('open'); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  return <details ref={ref} className={`pattern-menu${wide ? ' wide' : ''}`} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary aria-label={label} title={label}>{title}<span className="pattern-menu-chevron" aria-hidden="true">⌄</span></summary>
    <div className="pattern-menu-panel">{children}</div>
  </details>;
}
