'use client';

import { memo, useMemo, useRef } from 'react';
import { motion } from 'motion/react';
import { figuresOf } from '@/components/matchups/figures';
import HoverCard from '@/components/matchups/HoverCard';
import type { Look } from '@/components/matchups/look';
import { bestOpponent, matchupsOf } from '@/components/matchups/matchups';
import MatchupsTable from '@/components/matchups/MatchupsTable';
import type { TileFigures } from '@/components/matchups/MatrixFade';
import { Names } from '@/components/matchups/Names';
import { cardSize, tileSize } from '@/components/matchups/size';
import TableChange from '@/components/matchups/TableChange';
import { NO_MATCHUPS, Totals } from '@/components/matchups/Totals';
import { useFlashes } from '@/components/matchups/useFlashes';
import { useHover } from '@/components/matchups/useHover';
import { useCardRoom, useCellWidth, useTileFigures } from '@/components/matchups/useRooms';
import { GLIDE } from '@/lib/glide';
import { ALL_TABLES, type ModelStats } from '@/lib/stats';

type Props = { models: ModelStats[]; bigBlind: number; seats: string[]; mini: boolean; table: string; leader?: string | null; tileFigures: TileFigures };

function Matchups({ models, bigBlind, seats, mini, table, leader, tileFigures: [tileShows, setTileShows] }: Props) {
  const frame = useRef<HTMLDivElement>(null), matrix = useRef<HTMLDivElement>(null);
  const opened = !mini, fits = useTileFigures(matrix, models.length, mini, setTileShows);
  const look: Look = { opened, oneTable: opened && table !== ALL_TABLES, figures: (opened ? tileShows : fits) ? 'shown' : opened ? 'fading in' : 'none' };
  const rows = useMemo(() => matchupsOf(models, bigBlind, seats), [models, bigBlind, seats]);
  const { spot, hide, pointer, keys } = useHover(rows);
  const room = useCardRoom(frame, opened, rows.map(r => r.name).sort().join('|'));
  const size = opened ? cardSize(rows.length, seats.length, room) : tileSize(rows.length);
  const cellWidth = useCellWidth(matrix, rows.length, opened);
  const figures = figuresOf(rows, cellWidth, size.text, opened ? { room: size.totals - 8, text: size.text } : undefined);
  useFlashes(frame, figures, `${cellWidth}|${size.text}|${table}`);
  const place = mini ? 'flex-1 min-h-0' : size.card ? 'mx-auto my-auto' : 'w-max mx-auto my-auto';
  return (
    <TableChange table={table} glides={look.oneTable} frame={frame}>
      <div ref={frame} className={`relative flex flex-col ${place} ${rows.some(r => r.joins) ? 'adds' : ''}`} style={size.card}>
        <div className={`flex ${size.card ? 'justify-start' : 'justify-center-safe'} tabular-nums ${mini ? 'flex-1 min-h-0' : 'text-body'}`} style={{ fontSize: size.text }} onMouseLeave={hide}>
          <Names rows={rows} size={size} look={look} leader={leader} lit={spot?.row} />
          <motion.div ref={matrix} {...(opened && pointer)} {...(look.oneTable && keys)} layout layoutDependency={mini} transition={GLIDE} className="shrink-0" style={{ width: size.width, height: `calc(${size.height} + ${size.strip}px)` }}>
            <MatchupsTable rows={rows} figures={figures} look={look} size={size} spot={spot} best={bestOpponent(rows.find(r => r.name === leader))} />
          </motion.div>
          {opened && <Totals rows={rows} figures={figures} size={size} look={look} />}
        </div>
        <HoverCard spot={spot} rows={rows} />
      </div>
    </TableChange>
  );
}

export default memo(function HeadToHead(props: Props) {
  return props.models.length ? <Matchups {...props} /> : NO_MATCHUPS;
});
