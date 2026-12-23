import { useRef } from 'react';
import { figuresOf } from '@/components/matchups/figures';
import HoverCard from '@/components/matchups/HoverCard';
import type { Look } from '@/components/matchups/look';
import { bestOpponent, matchupsOf } from '@/components/matchups/matchups';
import MatchupsTable from '@/components/matchups/MatchupsTable';
import { PhoneNames } from '@/components/matchups/Names';
import { phoneSize } from '@/components/matchups/size';
import { NO_MATCHUPS, PhoneRanking } from '@/components/matchups/Totals';
import { useFlashes } from '@/components/matchups/useFlashes';
import { useHover } from '@/components/matchups/useHover';
import { useCellWidth } from '@/components/matchups/useRooms';
import type { ModelStats } from '@/lib/stats';

const LOOK: Look = { opened: true, oneTable: false, figures: 'fading in' };
const TOTAL = { room: 34, text: 12 };
type Props = { models: ModelStats[]; bigBlind: number; seats: string[]; leader?: string | null };

function Matchups({ models, bigBlind, seats, leader }: Props) {
  const frame = useRef<HTMLDivElement>(null), matrix = useRef<HTMLDivElement>(null);
  const rows = matchupsOf(models, bigBlind, seats), { spot, hide, pointer } = useHover(rows);
  const cellWidth = useCellWidth(matrix, rows.length, true), size = phoneSize(rows.length, seats.length, cellWidth);
  const figures = figuresOf(rows, cellWidth, size.text, TOTAL);
  useFlashes(frame, figures, `${cellWidth}|${size.text}`);
  return (
    <div ref={frame} className={`relative flex flex-col w-max flex-1 ${rows.some(r => r.joins) ? 'adds' : ''}`}>
      <div className="flex justify-center-safe tabular-nums text-body" style={{ fontSize: size.text }} onMouseLeave={hide}>
        <PhoneNames rows={rows} size={size} leader={leader} lit={spot?.row} />
        <div ref={matrix} {...pointer} className="shrink-0" style={{ width: size.width, height: `calc(${size.height} + ${size.strip}px)` }}>
          <MatchupsTable rows={rows} figures={figures} look={LOOK} size={size} spot={spot} best={bestOpponent(rows.find(r => r.name === leader))} />
        </div>
      </div>
      <PhoneRanking rows={rows} figures={figures} leader={leader} />
      <HoverCard spot={spot} rows={rows} />
    </div>
  );
}

export default function PhoneMatchups(props: Props) {
  return props.models.length ? <Matchups {...props} /> : NO_MATCHUPS;
}
