import { useLayoutEffect, useRef, useState } from 'react';

// Account for the SVG viewBox and letterboxing at every editor size.
export function svgPoint(svg: SVGSVGElement, clientX: number, clientY: number) {
  const matrix = svg.getScreenCTM();
  return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()) : new DOMPoint();
}
export function useSvgSize(initialHeight: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 900, height: initialHeight });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}
