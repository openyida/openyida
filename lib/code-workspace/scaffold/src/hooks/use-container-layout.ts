import { useLayoutEffect, useRef, useState } from 'react';

// Adapted from OpenYida's canvas-responsive-layout sample; observes the actual container.
export const DEFAULT_BREAKPOINTS = Object.freeze({ compact: 600, stacked: 768, wide: 1024 });
export function getLayout(width: number) {
  return width < DEFAULT_BREAKPOINTS.compact ? 'compact' : width < DEFAULT_BREAKPOINTS.wide ? 'regular' : 'wide';
}
export function useContainerLayout() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const frame = useRef(0);
  const [measurement, setMeasurement] = useState({ width: 0, layout: 'regular' });
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const view = root.ownerDocument.defaultView!;
    let active = true;
    function measure() {
      if (!active) return;
      if (frame.current) view.cancelAnimationFrame(frame.current);
      frame.current = view.requestAnimationFrame(() => {
        frame.current = 0;
        if (!active) return;
        const width = Math.round(root!.getBoundingClientRect().width);
        setMeasurement(current => current.width === width ? current : { width, layout: getLayout(width) });
      });
    }
    const observer = view.ResizeObserver ? new view.ResizeObserver(measure) : null;
    if (observer) observer.observe(root);
    else view.addEventListener('resize', measure);
    measure();
    return () => {
      active = false;
      observer?.disconnect();
      if (!observer) view.removeEventListener('resize', measure);
      if (frame.current) view.cancelAnimationFrame(frame.current);
    };
  }, []);
  return { rootRef, ...measurement };
}
