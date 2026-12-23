import LLMLogo from '@/components/LLMLogo';
import { grouped, signed } from '@/lib/format';
import { modelButton } from '@/lib/modelView';
import { POSITIONS } from '@/lib/positions';
import { DASH, type ModelStats, chips, netColor, pct } from '@/lib/stats';
import { TEXT } from '@/lib/tokens';
import type { SheetRow } from './SheetTable';

const seat = (position: string) => POSITIONS.findIndex(p => p.id === position) + 1 || 99;

export const positionRows = (m: ModelStats): SheetRow[] =>
  Object.entries(m.by_position).sort(([a], [b]) => seat(a) - seat(b)).map(([position, p]) => ({
    key: position, name: position, figures: [grouped(p.hands), pct(p.vpip), pct(p.pfr)], result: signed(p.bb100), color: netColor(p.bb100),
  }));

export const opponentRows = (m: ModelStats): SheetRow[] =>
  Object.entries(m.vs).sort(([, a], [, b]) => b.net_chips - a.net_chips).map(([name, v]) => ({
    key: name,
    name: (
      <button {...modelButton(name)} className="flex w-full items-center gap-s2 text-left cursor-pointer hover:underline" style={{ color: TEXT }}>
        <LLMLogo model={name} size={18} />
        {name}
      </button>
    ),
    figures: [v.pots === null ? DASH : grouped(v.pots)], result: chips(v.net_chips), color: netColor(v.net_chips),
  }));
