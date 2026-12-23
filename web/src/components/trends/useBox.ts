import { useLayoutEffect, useState } from 'react';
import type { Box } from './frame';

export function useBox(area: React.RefObject<HTMLElement | null>, opened: boolean) {
  const [box, setBox] = useState<Box>({ width: 720, height: 300 });
  useLayoutEffect(() => {
    const el = area.current!;
    const measure = () => setBox(was => (was.width === el.clientWidth && was.height === el.clientHeight ? was : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [area, opened]);
  return box;
}
