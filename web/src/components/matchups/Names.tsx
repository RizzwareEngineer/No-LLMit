import { motion } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import { LEADS, type Look, PIN, UNDERLINED, joining } from './look';
import type { MatchupRow } from './rows';
import { RANK_W, type Size } from './size';
import { GLIDE } from '@/lib/glide';
import { modelButton } from '@/lib/modelView';

export const RankNumber = ({ rank, className = '', style }: { rank: number; className?: string; style?: React.CSSProperties }) => (
  <span aria-hidden data-n={rank} className={`${className} font-semibold after:content-[attr(data-n)] text-muted`} style={style} />
);

const COLUMN = 'shrink-0 flex flex-col', PINNED = `${COLUMN} ${PIN} left-0 z-[2]`, CORNER = 'flex shrink-0 items-end justify-end pr-s1 pb-s1';
const NAME = 'flex items-center justify-end min-w-0 whitespace-nowrap', IN_CARD = 'cursor-pointer font-bold md:font-semibold hover:underline';
const LABEL = 'truncate rounded-sm px-s1';
type NamesProps = { rows: MatchupRow[]; size: Size; leader?: string | null; lit?: string | null };

function RowRank({ rank }: { rank: number }) {
  return <RankNumber rank={rank} className="add-in shrink-0 text-right pr-s1 text-small" style={{ width: RANK_W }} />;
}

export function Names({ rows, size, leader, lit, look }: NamesProps & { look: Look }) {
  const { opened, oneTable } = look;
  return (
    <div className={opened ? PINNED : COLUMN} style={{ width: size.names, fontSize: size.text }}>
      <span className={`${CORNER} ${opened ? `${PIN} top-0 z-[1]` : ''}`} style={{ height: size.strip }}>
        {opened && <span className="add-in text-small leading-none font-semibold whitespace-nowrap text-muted" title="Rows and columns run in the same order: best bb/100 first">Ranked by bb/100</span>}
      </span>
      {rows.map(({ name, joins }, i) => (
        <button key={name} {...modelButton(name)} data-row-name tabIndex={opened ? undefined : -1} title={name} className={`${NAME} ${opened ? IN_CARD : 'pointer-events-none pr-s1 text-body font-semibold'} ${joining(joins)} text-ink`} style={{ height: size.line }}>
          <motion.span data-glide={oneTable ? `n:${name}` : undefined} layout="position" layoutDependency={!opened} transition={GLIDE} translate="no" className={`${LABEL} ${name === leader ? LEADS : ''} ${lit === name ? UNDERLINED : ''}`}>{name}</motion.span>
          {opened && <RowRank rank={i + 1} />}
        </button>
      ))}
    </div>
  );
}

export function PhoneNames({ rows, size, leader, lit }: NamesProps) {
  return (
    <div className={PINNED} style={{ width: size.names, fontSize: size.text }}>
      <span className={`${CORNER} ${PIN} top-0 z-[1]`} style={{ height: size.strip }} />
      {rows.map(({ name, joins }, i) => (
        <button key={name} {...modelButton(name)} data-row-name title={name} aria-label={name} className={`${NAME} ${IN_CARD} text-body ${joining(joins)} text-ink`} style={{ height: size.line }}>
          <span translate="no" className={`${LABEL} ${name === leader ? LEADS : ''} ${lit === name ? UNDERLINED : ''}`}><LLMLogo model={name} size={24} /></span>
          <RowRank rank={i + 1} />
        </button>
      ))}
    </div>
  );
}
