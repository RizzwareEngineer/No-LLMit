import type { DataRow } from '@/lib/aboutData';
import type { Step } from '@/lib/aboutSteps';

export type PanelName = Step | 'caveats';
export type Side = 'left' | 'right';
export type OpenPanel = { name: PanelName; side: Side; row: DataRow | null };
export type PanelEvent = { kind: 'open'; panel: OpenPanel } | { kind: 'close'; name: PanelName } | { kind: 'leave' };

export function panelAfter(open: OpenPanel | null, e: PanelEvent): OpenPanel | null {
  switch (e.kind) {
    case 'open': return e.panel;
    case 'close': return open?.name === e.name ? null : open;
    case 'leave': return null;
  }
}

export const openerOf = (name: PanelName) => (name === 'caveats' ? '[data-caveats]' : name === 3 ? '[data-more], [data-more-link]' : `[data-detail-action="${name}"]`);

export const panelSide = (seatX: number | null, frameW: number): Side => (seatX !== null && frameW > 0 && seatX < frameW / 2 ? 'right' : 'left');
