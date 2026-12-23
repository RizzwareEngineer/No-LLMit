import { useEffect, useEffectEvent, useReducer } from 'react';
import type { DataRow } from '@/lib/aboutData';
import { openerOf, panelAfter, panelSide, type PanelName } from '@/components/about/panelState';

function useEscape(on: boolean, escape: () => void) {
  const escaped = useEffectEvent(escape);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      escaped();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
}

function sideAwayFrom(frame: HTMLElement | null, seat: number) {
  const box = frame?.getBoundingClientRect(), logo = frame?.querySelector(`[data-picture="table"] [data-seat="${seat}"] [data-lod-logo]`)?.getBoundingClientRect();
  return panelSide(logo && box ? logo.left + logo.width / 2 - box.left : null, box?.width ?? 0);
}

export function usePanel(how: React.RefObject<HTMLElement | null>, shown: boolean) {
  const [panel, send] = useReducer(panelAfter, null);
  if (!shown && panel) send({ kind: 'leave' });
  const open = (name: PanelName, seat: number, row: DataRow | null = null) =>
    send({ kind: 'open', panel: { name, side: sideAwayFrom(how.current?.querySelector<HTMLElement>('[data-frame]') ?? null, seat), row } });
  const close = (name: PanelName) => {
    send({ kind: 'close', name });
    [...(how.current?.querySelectorAll<HTMLElement>(openerOf(name)) ?? [])].find(b => b.offsetParent)?.focus({ preventScroll: true });
  };
  useEscape(panel !== null, () => { if (panel) close(panel.name); });
  return { panel, open, close, leave: () => send({ kind: 'leave' }) };
}
