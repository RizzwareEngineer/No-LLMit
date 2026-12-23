import { memo } from 'react';
import { motion } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import { LEADS, type Look, PIN, joining } from '@/components/matchups/look';
import type { Cell, MatchupRow } from '@/components/matchups/matchups';
import { RankNumber } from '@/components/matchups/Names';
import type { Size } from '@/components/matchups/size';
import type { Figures } from '@/components/matchups/figures';
import type { Spot } from '@/components/matchups/useHover';
import { SEATS } from '@/lib/constants';
import { GLIDE } from '@/lib/glide';
import { DASH } from '@/lib/stats';
import { TEXT } from '@/lib/tokens';

const CORNER = `p-0 ${PIN} top-0 z-[1]`;

function Heading({ name, rank, logo, look }: { name: string; rank: number; logo: number; look: Look }) {
  return (
    <>
      <motion.span layout="position" layoutDependency={look.opened} transition={GLIDE} className="flex items-center justify-center gap-s1">
        <span data-glide={look.oneTable ? `c:${name}` : undefined} className="inline-flex"><LLMLogo model={name} size={logo} /></span>
        {look.opened && <RankNumber rank={rank} className="add-in text-small" />}
      </motion.span>
      <span className="sr-only">{name}</span>
    </>
  );
}

const Figure = memo(function Figure({ text, opened, fadesIn }: { text: string; opened: boolean; fadesIn: boolean }) {
  return <motion.span aria-hidden layout="position" layoutDependency={opened} transition={GLIDE} className={`inline-block ${fadesIn ? 'add-in' : ''}`}>{text}</motion.span>;
});

function MatchupCell({ cell, figure, look, lit, className }: { cell: Cell; figure: string; look: Look; lit: boolean; className: string }) {
  const { key, met, itself, spoken, color, background } = cell, named = met && look.figures === 'none';
  return (
    <td
      data-cell={key}
      data-glide={look.oneTable ? key : undefined}
      tabIndex={!look.oneTable || itself ? undefined : lit ? 0 : -1}
      title={named ? cell.title : undefined}
      className={`p-0 rounded-sm text-center ${met ? 'relative whitespace-nowrap overflow-hidden' : ''} ${className}`}
      style={{ color, background, outline: lit && (met || look.oneTable) ? `2px solid ${TEXT}` : undefined }}
    >
      {met ? !named && <Figure text={figure} opened={look.opened} fadesIn={look.figures === 'fading in'} />
        : !itself && look.opened && <span aria-hidden>{DASH}</span>}
      {spoken && <span className="sr-only">{spoken}</span>}
    </td>
  );
}

export default function MatchupsTable({ rows, figures, look, size, spot, best }: { rows: MatchupRow[]; figures: Figures; look: Look; size: Size; spot: Spot | null; best?: string }) {
  const { opened } = look, logo = !opened ? 16 : rows.length > SEATS ? 20 : 24;
  const edge = (name: string) => (opened ? `0 0 0 1px white${spot?.col === name ? `, inset 0 -2px 0 ${TEXT}` : ''}` : undefined);
  return (
    <table className="w-full h-full table-fixed border-separate border-spacing-px">
      <caption className="sr-only">Matchups: big blinds each row model won from each column model per 100 hands they were dealt in together, in bb/100 rank order</caption>
      <colgroup><col style={{ width: 0 }} />{rows.map(({ name }) => <col key={name} />)}</colgroup>
      <thead>
        <tr style={{ height: size.strip - 1 }}>
          <th aria-hidden className={opened ? CORNER : 'p-0'} />
          {rows.map(({ name, joins }, i) => (
            <th key={name} scope="col" title={name} className={`${opened ? CORNER : 'p-0'} font-semibold rounded-sm ${joining(joins)}`} style={{ background: name === best ? `linear-gradient(${LEADS}, ${LEADS}) white` : undefined, boxShadow: edge(name) }}>
              <Heading name={name} rank={i + 1} logo={logo} look={look} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.name} style={{ height: size.row }} className={joining(row.joins)}>
            <th scope="row" className="p-0 overflow-hidden"><span className="sr-only">{row.name}</span></th>
            {row.cells.map((cell, i) => (
              <MatchupCell key={cell.col} cell={cell} figure={figures[cell.key]} look={look} lit={spot?.row === cell.row && spot.col === cell.col} className={joining(!row.joins && rows[i].joins)} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
