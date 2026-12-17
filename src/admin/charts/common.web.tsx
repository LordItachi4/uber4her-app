// Shared pieces for the dashboard's small SVG charts (no chart package needed).
import { useEffect, useRef, useState } from 'react';

/** Width of the chart's box in pixels, kept up to date when the window resizes. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A rounded axis maximum and 4 evenly spaced ticks. */
export function niceTicks(max: number) {
  if (max <= 0) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const s = step < 1 ? 1 : step;
  return { top: s * 4, ticks: [0, s, s * 2, s * 3, s * 4] };
}

/** Which x labels to print so they never collide (about one every 70 px). */
export function labelEvery(count: number, width: number) {
  return Math.max(1, Math.ceil(count / Math.max(1, Math.floor(width / 70))));
}

export const PAD = { top: 8, right: 8, bottom: 24, left: 44 };
