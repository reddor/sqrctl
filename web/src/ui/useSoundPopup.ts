import { useEffect, useLayoutEffect, useRef } from 'react';

// Both the picker and the card menu render outside the scrolling strip.
export function useSoundPopup(anchor: HTMLElement | DOMRect, trigger: HTMLElement | undefined, close: () => void, pinned = false) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = panel.current!, viewport = window.visualViewport;
    const position = () => {
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      const strip = anchor instanceof HTMLElement;
      const rect = strip ? anchor.getBoundingClientRect() : anchor;
      el.style.maxWidth = (width - 16) + 'px';
      el.style.maxHeight = Math.min(height - 16, strip ? Math.max(220, rect.top - y - 14) : height) + 'px';
      const button = trigger?.getBoundingClientRect();
      const left = button ? button.left + (button.width - el.offsetWidth) / 2 : rect.left;
      const top = strip ? rect.top - el.offsetHeight - 6 : rect.top;
      el.style.left = Math.max(x + 8, Math.min(left, x + width - el.offsetWidth - 8)) + 'px';
      el.style.top = Math.max(y + 8, Math.min(top, y + height - el.offsetHeight - 8)) + 'px';
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [anchor, trigger]);
  useEffect(() => {
    if (pinned) return;
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !trigger?.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [close, trigger, pinned]);
  return panel;
}
