import { useEffect } from 'react';
import { currentScreen, setScreen } from '@/lib/paging';
import { END_SCREEN } from '@/lib/statsScreens';

const screenOf = (section: Element) => (section.id === END_SCREEN ? END_SCREEN : `phone-${section.id}`);

export function usePhoneScreen(room: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const sections = [...room.current?.querySelectorAll(':scope > section') ?? []];
    const inMiddle = new Set<Element>();
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => (e.isIntersecting ? inMiddle.add(e.target) : inMiddle.delete(e.target)));
      const now = [...inMiddle].pop();
      if (now) setScreen(screenOf(now));
      else if (sections.some(s => screenOf(s) === currentScreen())) setScreen('');
    }, { rootMargin: '-50% 0px -50% 0px' });
    sections.forEach(s => io.observe(s));
    return () => { io.disconnect(); setScreen(''); };
  }, [room]);
}
