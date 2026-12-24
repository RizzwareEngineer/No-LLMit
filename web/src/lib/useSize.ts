import { useLayoutEffect, useState } from 'react';

const UNKNOWN = { width: 0, height: 0 };

export function useSize(ref: React.RefObject<HTMLElement | null>, first = UNKNOWN, measureAgainOn?: unknown) {
  const [size, setSize] = useState(first);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setSize(was => (was.width === el.clientWidth && was.height === el.clientHeight ? was : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, measureAgainOn]);
  return size;
}
