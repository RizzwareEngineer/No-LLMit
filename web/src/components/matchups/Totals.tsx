import { motion } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import NameForm from '@/components/NameForm';
import { LEADS, type Look, PIN, joining } from '@/components/matchups/look';
import { FAINT, type MatchupRow, type Total } from '@/components/matchups/matchups';
import { RankNumber } from '@/components/matchups/Names';
import type { Size } from '@/components/matchups/size';
import type { Figures } from '@/components/matchups/figures';
import { GLIDE } from '@/lib/glide';
import { modelButton } from '@/lib/modelView';
import { DASH } from '@/lib/stats';
import { MUTED, TEXT } from '@/lib/tokens';

export const NO_MATCHUPS = <p className="text-body" style={{ color: MUTED }}>No shared pots yet.</p>;

const TITLE = 'Big blinds won per 100 hands played at the tables chosen.';
const colors = ({ color, few }: Total) => ({ color, opacity: few ? FAINT : undefined });
const TotalFigure = ({ total, figure }: { total: Total; figure: string }) => (total.none ? DASH : <><span aria-hidden>{figure}</span><span className="sr-only">{total.spoken}</span></>);

export function Totals({ rows, figures, size, look }: { rows: MatchupRow[]; figures: Figures; size: Size; look: Look }) {
  return (
    <motion.div layout="position" layoutDependency={look.opened} transition={GLIDE} className="add-in shrink-0 flex flex-col font-bold md:font-semibold md:sticky md:right-0 md:bg-white z-[2]" style={{ width: size.totals }}>
      <span title={TITLE} className={`shrink-0 flex items-end pl-s2 pb-s1 text-body leading-none font-semibold ${PIN} top-0`} style={{ height: size.strip, color: MUTED }}>Total</span>
      {rows.map(({ name, joins, total }) => (
        <div key={name} data-cell={total.key} data-glide={look.oneTable ? `t:${name}` : undefined} className={`flex items-center pl-s2 whitespace-nowrap ${joining(joins)}`} style={{ height: size.line, ...colors(total) }}>
          <TotalFigure total={total} figure={figures[total.key]} />
        </div>
      ))}
    </motion.div>
  );
}

export function PhoneRanking({ rows, figures, leader }: { rows: MatchupRow[]; figures: Figures; leader?: string | null }) {
  return (
    <ol className="sticky left-0 w-[100cqw] flex-1 mt-s2 grid grid-cols-2 content-evenly gap-x-s2 gap-y-s1 text-small tabular-nums">
      {rows.map(({ name, joins, total }, i) => (
        <li key={name} className={`flex items-center gap-s1 min-w-0 h-5 ${joining(joins)}`}>
          <RankNumber rank={i + 1} className="shrink-0" />
          <LLMLogo model={name} size={14} />
          <button {...modelButton(name)} title={name} translate="no" className="block min-w-0 max-w-full truncate rounded-sm px-px font-semibold text-left cursor-pointer" style={{ color: TEXT, background: name === leader ? LEADS : undefined }}><NameForm name={name} /></button>
          <span data-cell={total.key} data-hands={total.hands} title={TITLE} className="ml-auto shrink-0 font-bold" style={colors(total)}><TotalFigure total={total} figure={figures[total.key]} /></span>
        </li>
      ))}
    </ol>
  );
}
