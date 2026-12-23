import { useEffect } from 'react';
import { tileState } from '@/components/stats/tileMoves';
import { setScreen, setTargetScreen, targetScreen } from '@/lib/paging';
import { END_SCREEN } from '@/lib/statsScreens';

export function useCurrentScreen(stats: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const screens = [...document.querySelectorAll('[data-screen]')];
    const show = (id: string) => {
      setTargetScreen(null);
      setScreen(id === 'stats' ? tileState().tile ?? id : id);
      stats.current?.toggleAttribute('inert', id === END_SCREEN);
    };
    const inMiddle = () => screens.find(s => { const r = s.getBoundingClientRect(); return r.top <= innerHeight / 2 && r.bottom > innerHeight / 2; });
    const onScrollEnd = () => { const target = targetScreen(); if (target !== null) show(inMiddle()?.id ?? target); };
    const io = new IntersectionObserver(
      entries => entries.forEach(e => { if (e.isIntersecting && [null, e.target.id].includes(targetScreen())) show(e.target.id); }),
      { rootMargin: '-50% 0px -50% 0px' },
    );
    setTargetScreen(null);
    screens.forEach(s => io.observe(s));
    window.addEventListener('scrollend', onScrollEnd);
    return () => { io.disconnect(); window.removeEventListener('scrollend', onScrollEnd); };
  }, [stats]);
}
