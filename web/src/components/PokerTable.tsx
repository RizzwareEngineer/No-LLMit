"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useReducedMotion } from "motion/react";
import Player from "@/components/Player";
import TableFelt, { FeltBet } from "@/components/TableFelt";
import { FarContext } from "@/components/StackGlyph";
import TableMotion, { onScreen } from "@/components/TableMotion";
import { BOARD_MS, CARD_LOD_VARS, type BoardFrame, type DealStep, boardAt, dealSteps, nextChange, stepTo, stepsEnd } from "@/lib/boardDeal";
import { playSound } from "@/lib/sound";
import { PlayerState, TableNoticePayload } from "@/lib/api";
import { useHydrated } from "@/lib/tableSwitches";
import { FAR_LOGO, SEAT, SEAT_CELL_CLASS, SEAT_LOGO, SEAT_ROW_CLASS } from "@/lib/sizes";
import { CARD_FLIGHT, NO_DECK, type Surface, dealStart, deckAfter, deckNext, deckOf, firstHandOf, holeCardsDealt, shownAtOf } from "@/lib/tableMotion";
import type { ButtonDetermination } from "@/lib/stream";
import { SHADOW } from "@/lib/tokens";

interface PlayerLayout {
  top: number[];
  left: number[];
  right: number[];
  bottom: number[];
}

interface WinnerInfo {
  amount: number;
  handDesc: string;
}

interface PokerTableProps {
  players: PlayerState[];
  currentPlayerIdx: number;
  communityCards: string[];
  pot: number;
  winnersByIdx?: Record<number, WinnerInfo>;
  nextDealAt?: number | null;
  thinkingPlayerIdx?: number;
  buttonDetermination?: ButtonDetermination | null;
  notice?: TableNoticePayload | null;
  street: string;
  handNumber: number;
  lod?: { k: number; morph?: boolean } | null;
  still?: boolean;
  view?: string | null;
  surface?: Surface;
  epoch?: number;
  runOut?: boolean;
}

type BoardRun = { key: string; cards: string[]; settled: number; steps: DealStep[]; queued: [number, number] | null; now: number; chime: number };

const sameStart = (a: readonly string[], b: readonly string[]) => a.length <= b.length && a.every((c, i) => b[i] === c);
const hostOf = (root: React.RefObject<HTMLElement | null>) => root.current?.parentElement ?? null;
const seen = (root: React.RefObject<HTMLElement | null>) => { const h = hostOf(root); return !!h && onScreen(h); };

function useBoardDeal(cards: string[], key: string, animate: boolean, ended: boolean, root: React.RefObject<HTMLElement | null>): BoardFrame & { dealing: boolean } {
  const [run, setRun] = useState<BoardRun>({ key, cards, settled: cards.length, steps: [], queued: null, now: 0, chime: 0 });
  let r = run;
  if (ended && (run.steps.length || run.queued || cards !== run.cards || key !== run.key)) {
    r = { key, cards, settled: cards.length, steps: [], queued: null, now: 0, chime: run.chime };
    setRun(r);
  } else if (cards !== run.cards || key !== run.key) {
    const same = key === run.key && sameStart(run.cards, cards);
    const target = Math.max(run.settled, run.queued?.[1] ?? 0, ...run.steps.flatMap(s => s.slots.map(i => i + 1)));
    if (!same || !animate) r = { key, cards, settled: cards.length, steps: [], queued: null, now: 0, chime: run.chime + (same && cards.length > run.cards.length ? 1 : 0) };
    else if (cards.length > target) r = { ...run, cards, queued: [run.queued?.[0] ?? target, cards.length] };
    else r = { ...run, cards };
    setRun(r);
  }
  useEffect(() => {
    if (run.chime && seen(root)) playSound('deal');
  }, [run.chime, root]);
  useLayoutEffect(() => {
    if (!run.queued) return;
    const t = performance.now();
    const [from, to] = run.queued;
    const tail = stepsEnd(run.steps);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRun(v => ({ ...v, queued: null, now: t, steps: [...v.steps, ...dealSteps(from, to, tail > t ? tail + BOARD_MS.street : t)] }));
  }, [run.queued, run.steps]);
  useEffect(() => {
    if (!run.steps.length) return;
    const at = nextChange(run.steps, run.now);
    if (at === Infinity) {
      const settled = run.cards.length;
      const timer = setTimeout(() => setRun(v => (v.steps === run.steps ? { ...v, steps: [], settled } : v)), 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => {
      const now = stepTo(run.now, performance.now(), at, document.hidden);
      if (seen(root)) for (const s of run.steps) {
        if (s.kind === 'card' && s.land > run.now && s.land <= now) playSound('deal');
        if (s.kind === 'flip' && s.at > run.now && s.at <= now) playSound('flip');
      }
      setRun(v => (v.steps === run.steps ? { ...v, now } : v));
    }, Math.max(0, at - performance.now()));
    return () => clearTimeout(timer);
  }, [run.steps, run.now, run.cards.length, root]);
  const frame = boardAt(cards.length, r.settled, r.steps, r.now);
  if (r.queued) for (let i = r.queued[0]; i < r.queued[1]; i++) frame.slots[i] = 'hidden';
  return { ...frame, dealing: frame.slots.slice(0, cards.length).some(s => s !== 'up') || frame.flipping };
}

const LOD = { logo: FAR_LOGO.near / SEAT_LOGO, pot: 20, minText: 11, boardDown: 8, potUp: 6 } as const;

export default memo(PokerTable);

function PokerTable({
  players,
  currentPlayerIdx,
  communityCards,
  pot,
  winnersByIdx = {},
  nextDealAt = null,
  thinkingPlayerIdx,
  buttonDetermination,
  notice,
  street,
  handNumber,
  still = false,
  lod = null,
  view,
  surface = 'table',
  epoch = 0,
  runOut: runOutFlag = false,
}: PokerTableProps) {
  const layout = getPlayerLayout(players.length || 9);
  const hidePositions = !!buttonDetermination;
  const shown = (p: PlayerState) => !!p.acted;

  const reduce = useReducedMotion();
  const [firstHand, setFirstHand] = useState(0);
  const first = firstHandOf(firstHand, handNumber, players.length);
  if (first !== firstHand) setFirstHand(first);
  const mounted = useHydrated();
  const [shownAt, setShownAt] = useState({ mounted, view, epoch, hand: 0 });
  const nextShownAt = shownAtOf(shownAt, mounted, view, epoch, handNumber);
  if (nextShownAt !== shownAt) setShownAt(nextShownAt);
  const { switched, dealt } = holeCardsDealt({ reduce, still, firstHand, hand: handNumber, shownAtHand: shownAt.hand });
  const [deckRun, toDeck] = useReducer(deckAfter, NO_DECK);
  const deck = deckOf(deckRun, { view, epoch, hand: handNumber, ended: street === 'complete', reduce: !!reduce });
  useEffect(() => {
    const at = deckNext(deckRun);
    if (at === Infinity) return;
    const t = setTimeout(() => toDeck({ kind: 'tick', at: Math.max(at, Date.now()) }), Math.max(0, at - Date.now()));
    return () => clearTimeout(t);
  }, [deckRun]);
  const anchor = useRef<HTMLSpanElement>(null);
  const blank = players.length === 0;
  const dealer = !blank && !still;
  const board = useBoardDeal(communityCards, `${view ?? ''}#${epoch}#${handNumber}`, dealer && !reduce, street === 'complete', anchor);
  const runOut = (runOutFlag || players.some(p => p.winChance != null)) && street !== 'complete';

  const delays = useMemo(() => (dealt ? players.map((_, idx) => [0, 1].map(round => dealStart(players, idx, round) + CARD_FLIGHT)) : undefined), [dealt, players]);
  const cardStyle = { boxShadow: SHADOW };
  const seat = (idx: number) => blank ? <div data-seat={idx} className="h-full w-full rounded bg-white" style={cardStyle} /> : players[idx] && (
    <Player
      player={players[idx]}
      active={idx === currentPlayerIdx && street !== 'complete'}
      position={hidePositions ? '' : players[idx].position}
      winAmount={winnersByIdx[idx]?.amount}
      winDesc={winnersByIdx[idx]?.handDesc}
      isThinking={idx === thinkingPlayerIdx}
      showAction={shown(players[idx])}
      seatIdx={idx}
      handNumber={handNumber}
      fillIn={!switched}
      dealDelays={delays?.[idx]}
      allIn={players[idx].status === 'all-in' && street !== 'complete'}
      chance={runOut && (players[idx].status === 'active' || players[idx].status === 'all-in') ? (board.dealing ? null : players[idx].winChance ?? null) : undefined}
    />
  );

  const rows = Math.max(layout.left.length, layout.right.length);
  const betsOut = players.reduce((sum, p) => sum + p.currentBet, 0);
  const edge = (side: FeltBet['side'], seats: number[], n: number) =>
    seats.map((seat, i) => ({ seat, side, at: (i + 0.5) / n, amount: players[seat]?.currentBet ?? 0 }));
  const feltBets: FeltBet[] = [
    ...edge('top', layout.top, layout.top.length),
    ...edge('bottom', layout.bottom, layout.bottom.length),
    ...edge('left', layout.left, rows),
    ...edge('right', layout.right, rows),
  ];

  const felt = () => (
    <TableFelt
      cards={communityCards}
      pot={pot}
      betsOut={betsOut}
      bets={feltBets}
      winners={Object.entries(winnersByIdx).map(([idx, info]) => ({
        name: players[Number(idx)]?.name || `Player ${idx}`,
        amount: info.amount,
        handDesc: info.handDesc,
      }))}
      nextDealAt={notice ? null : nextDealAt}
      buttonDetermination={buttonDetermination}
      notice={notice}
      deck={deck}
      blank={blank}
      fillIn={!switched}
      view={view}
      board={dealer ? board : undefined}
      runOut={runOut}
    />
  );

  const numCols = layout.top.length + (layout.left.length > 0 ? 1 : 0) + (layout.right.length > 0 ? 1 : 0);
  const tableWidth = numCols * SEAT.w;
  const line = '1px solid rgba(55, 53, 47, 0.09)';

  const table = (
      <FarContext.Provider value={!!lod}>
      <div
        data-desk-table
        data-lod={lod ? (lod.morph ? 'morph' : 'far') : undefined}
        data-lod-pot={lod ? 'hide' : undefined}
        className="relative bg-white shrink-0 self-stretch rounded"
        style={{ width: tableWidth, ...cardStyle, ...(lod ? { '--lod-g': LOD.logo, ...CARD_LOD_VARS, '--lod-bd': `${LOD.boardDown}px`, '--lod-pu': `${LOD.potUp}px` } as CSSProperties : null) }}
      >
        <table role="presentation" className="table-fixed w-full h-full" style={{ borderCollapse: 'collapse', borderSpacing: 0 }}>
          <tbody>
            <tr>
              {layout.left.length > 0 && (
                <td className={SEAT_CELL_CLASS} style={{ borderRight: line, borderBottom: line }} />
              )}
              {layout.top.map((idx, i) => (
                <td
                  key={`top-${idx}`}
                  className={SEAT_CELL_CLASS}
                  style={{ borderBottom: line, borderRight: i < layout.top.length - 1 ? line : undefined }}
                >
                  {seat(idx)}
                </td>
              ))}
              {layout.right.length > 0 && (
                <td className={SEAT_CELL_CLASS} style={{ borderLeft: line, borderBottom: line }} />
              )}
            </tr>

            {Array.from({ length: rows }).map((_, rowIdx) => (
              <tr key={`middle-${rowIdx}`}>
                {layout.left.length > 0 && (
                  <td className={SEAT_CELL_CLASS} style={{ borderRight: line, borderBottom: line }}>
                    <div className="flex justify-end h-full">
                      {layout.left[rowIdx] !== undefined && seat(layout.left[rowIdx])}
                    </div>
                  </td>
                )}

                {rowIdx === 0 && (
                  <td colSpan={layout.top.length} rowSpan={rows} style={{ borderBottom: line }}>
                    <div className="flex items-center justify-center h-full">{felt()}</div>
                  </td>
                )}

                {layout.right.length > 0 && (
                  <td className={SEAT_CELL_CLASS} style={{ borderLeft: line, borderBottom: line }}>
                    <div className="flex justify-start h-full">
                      {layout.right[rowIdx] !== undefined && seat(layout.right[rowIdx])}
                    </div>
                  </td>
                )}
              </tr>
            ))}

            <tr>
              {layout.left.length > 0 && (
                <td className={SEAT_CELL_CLASS} style={{ borderRight: line }} />
              )}
              <td colSpan={layout.top.length} className={`${SEAT_ROW_CLASS} p-0`}>
                <div className="flex h-full">
                  {layout.bottom.map((playerIdx, i) => (
                    <div
                      key={`bottom-${playerIdx}`}
                      className="flex-1"
                      style={{ borderRight: i < layout.bottom.length - 1 ? line : undefined }}
                    >
                      {seat(playerIdx)}
                    </div>
                  ))}
                </div>
              </td>
              {layout.right.length > 0 && (
                <td className={SEAT_CELL_CLASS} style={{ borderLeft: line }} />
              )}
            </tr>
          </tbody>
        </table>
      </div>
      </FarContext.Provider>
  );

  return (
    <>
      <span ref={anchor} hidden />
      {!blank && !still && <TableMotion
        players={players}
        handNumber={handNumber}
        boardCount={communityCards.length}
        winnerIdxs={Object.keys(winnersByIdx).map(Number)}
        nextDealAt={street === 'complete' ? nextDealAt : null}
        onDeck={toDeck}
        notice={!!notice}
        view={view}
        ended={street === 'complete'}
        surface={surface}
        epoch={epoch}
      />}
      {table}
    </>
  );
}

function getPlayerLayout(count: number): PlayerLayout {
  switch (count) {
    case 6:
      return { top: [0, 1], left: [5], right: [2], bottom: [4, 3] };
    case 7:
      return { top: [0, 1, 2], left: [6], right: [3], bottom: [5, 4] };
    case 8:
      return { top: [0, 1], left: [7, 6], right: [2, 3], bottom: [5, 4] };
    case 9:
      return { top: [0, 1, 2], left: [8, 7], right: [3, 4], bottom: [6, 5] };
    default:
      return { top: [], left: [], right: [], bottom: [] };
  }
}

