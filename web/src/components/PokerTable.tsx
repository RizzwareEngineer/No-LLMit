"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { useReducedMotion } from "motion/react";
import Player, { LOGO_RIM } from "@/components/Player";
import TableFelt, { BetStack, FeltBet, GRID } from "@/components/TableFelt";
import { FarContext } from "@/components/StackGlyph";
import TableMotion, { onScreen } from "@/components/TableMotion";
import { BOARD_MS, CARD_LOD_VARS, type BoardFrame, type DealStep, boardAt, dealSteps, nextChange, stepTo, stepsEnd } from "@/lib/boardDeal";
import { playSound } from "@/lib/sound";
import { PlayerState, TableNoticePayload } from "@/lib/api";
import { ModelStats } from "@/lib/stats";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { FELT, LOGO, MIDDLE, POT_TOP, type Spot, css, seatPlace, seatSpots } from "@/lib/phoneTable";
import { useLayout, useTallTable } from "@/lib/tableSwitches";
import SeatStats from "@/components/SeatStats";
import { isDraftA } from "@/lib/layout";
import { FAR_LOGO, SEAT, SEAT_CELL_CLASS, SEAT_LOGO, SEAT_ROW_CLASS } from "@/lib/sizes";
import { CARD_FLIGHT, NO_DECK, type Surface, dealStart, deckAfter, deckNext, deckOf, firstHandOf, holeCardsDealt, shownAtOf } from "@/lib/tableMotion";
import Fit from "@/components/Fit";
const noSub = () => () => {};
import type { ButtonDetermination, Clock, DisplayState } from "@/lib/stream";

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
  stats?: Record<string, ModelStats>;
  display?: DisplayState | null;
  clock?: Clock | null;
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

const SAY: Record<string, string> = { FOLD: 'Fold', CHECK: 'Check', CALL: 'Call', RAISE: 'Raise', BET: 'Bet', ALL_IN: 'All-in' };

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
  stats,
  display = null,
  clock = null,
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
  const mounted = useLayout();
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

  const bb = useBigBlind();
  const turnKey = display ? `${handNumber}:${display.turn}` : '';
  const [turn, setTurn] = useState({ key: '', phase: '', bubble: null as { seat: number; text: string } | null });
  if (turnKey !== turn.key || (display?.phase ?? '') !== turn.phase) {
    const said = display?.phase === 'revealed' && turn.key === turnKey && turn.phase === 'reasoning' && display.action;
    setTurn({
      key: turnKey,
      phase: display?.phase ?? '',
      bubble: said ? { seat: display.playerIdx, text: `${SAY[display.action!] ?? display.action}${display.amount > 0 && display.action !== 'FOLD' && display.action !== 'CHECK' ? ` ${formatAmount(display.amount, bb)}` : ''}` } : turn.bubble,
    });
  }
  useEffect(() => {
    if (!turn.bubble) return;
    const t = setTimeout(() => setTurn(v => ({ ...v, bubble: null })), 2000);
    return () => clearTimeout(t);
  }, [turn.bubble]);

  const draftA = useSyncExternalStore(noSub, isDraftA, () => false);
  const tall = useTallTable() && draftA;
  const [open, setOpen] = useState<{ seat: number; at: { x: number; y: number } } | null>(null);
  if (mounted === 'desk' && open) setOpen(null);
  const oval = useRef<HTMLDivElement>(null);
  const openStats = (seat: number) => {
    const b = oval.current?.getBoundingClientRect();
    if (b) setOpen({ seat, at: { x: b.left + b.width / 2, y: b.top + b.height / 2 } });
  };
  const closeStats = useCallback(() => setOpen(null), []);

  const delays = useMemo(() => (dealt ? players.map((_, idx) => [0, 1].map(round => dealStart(players, idx, round) + CARD_FLIGHT)) : undefined), [dealt, players]);
  const cardStyle = { boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' };
  const seat = (idx: number, spot?: Spot) => blank ? <div data-seat={idx} className="h-full w-full rounded bg-white" style={cardStyle} /> : players[idx] && (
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
      compact={!!spot}
      spot={spot}
      ring={spot && idx === currentPlayerIdx ? clock : undefined}
      onOpen={spot ? () => openStats(idx) : undefined}
      bubble={spot && turn.bubble?.seat === idx ? turn.bubble.text : undefined}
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
  const tallSeats = tallSlots(players.length || 9);

  const felt = (compact = false, tallFelt = false) => (
    <TableFelt
      cards={communityCards}
      pot={pot}
      betsOut={betsOut}
      bets={compact || tallFelt ? undefined : feltBets}
      compact={compact}
      plain={tallFelt}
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

  const deskTable = (cls: string) => (
      <FarContext.Provider value={!!lod}>
      <div
        data-desk-table
        data-lod={lod ? (lod.morph ? 'morph' : 'far') : undefined}
        data-lod-pot={lod ? 'hide' : undefined}
        className={`${cls} relative bg-white shrink-0 self-stretch rounded`}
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
      {mounted !== 'desk' && draftA && !tall && <Fit w={tableWidth} data-a-table className="md:hidden">{deskTable('block')}</Fit>}
      {mounted !== 'desk' && tall && <div data-tall-room className="md:hidden flex flex-col justify-center">
        <Fit w={TALL.w} contain data-a-table data-tall-table>
          <div className="relative" style={{ height: TALL.h }}>
            <svg data-tall-felt aria-hidden className="absolute inset-0" width={TALL.w} height={TALL.h} viewBox={`0 0 ${TALL.w} ${TALL.h}`} style={{ filter: 'drop-shadow(rgba(15, 15, 15, 0.1) 0px 2px 4px)' }}>
              <clipPath id="tall-felt"><path d={TALL_FELT.edge} /></clipPath>
              <path d={TALL_FELT.edge} fill="white" stroke="rgba(15, 15, 15, 0.1)" />
              <path d={TALL_FELT.grid} clipPath="url(#tall-felt)" stroke="rgba(0, 0, 0, 0.03)" fill="none" />
            </svg>
            <div className="absolute" style={TALL_MID}>{felt(false, true)}</div>
            {!blank && tallSeats.map((s, idx) => <BetStack key={idx} seat={idx} amount={players[idx]?.currentBet ?? 0} style={TALL_BET(s)} />)}
            {tallSeats.map((s, idx) => (
              <div key={idx} className="absolute rounded bg-white" style={{ left: TALL_SLOTS[s][0], top: TALL_SLOTS[s][1], width: SEAT.w, height: SEAT.h }}>{seat(idx)}</div>
            ))}
          </div>
        </Fit>
      </div>}
      {mounted !== 'desk' && !draftA && <div ref={oval} data-oval className="md:hidden relative w-full" style={{ height: 'var(--oval-h)', marginTop: 'calc(var(--phone-slack, 0px) / 2)' }}>
        <div data-felt-oval aria-hidden className="absolute bg-white" style={{ left: FELT.side, right: FELT.side, top: FELT.top, bottom: FELT.bottom, borderRadius: '50%', ...GRID, boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.06) 0px 6px 24px' }} />
        <div className="absolute left-1/2 -translate-x-1/2 w-[180px] h-[116px]" style={{ top: css([MIDDLE[0], MIDDLE[1] + POT_TOP]) }}>{felt(true)}</div>
        {!blank && seatSpots(players.length).map((spot, idx) => (
          <BetStack key={idx} seat={idx} amount={players[idx]?.currentBet ?? 0} compact
            style={{ left: css([spot.x[0], spot.x[1] + spot.bet[0]]), top: css([spot.y[0], spot.y[1] + spot.bet[1]]), transform: 'translate(-50%, -50%)' }} />
        ))}
        {seatSpots(players.length || 9).map((spot, idx) => blank ? (
          <div key={idx} data-seat={idx} className="absolute pointer-events-none" style={seatPlace(spot).style}>
            <div className="absolute rounded-full bg-white" style={{ left: seatPlace(spot).logo[0] - LOGO / 2, top: seatPlace(spot).logo[1] - LOGO / 2, width: LOGO, height: LOGO, ...LOGO_RIM }} />
          </div>
        ) : <span key={players[idx]?.id ?? idx} className="contents">{seat(idx, spot)}</span>)}
        {open && players[open.seat] && <SeatStats name={players[open.seat].name} stats={stats?.[players[open.seat].name]} at={open.at} onClose={closeStats} />}
      </div>}

      {mounted !== 'phone' && deskTable('hidden md:block')}
    </>
  );
}

const TALL = { w: 760, h: 960, top: 64, bottom: 896, a: 170, b: 250, r: 40 };
const TALL_SLOTS = [[280, 0], [520, 208], [540, 416], [560, 624], [403, 832], [157, 832], [0, 624], [20, 416], [40, 208]];
const TALL_FILL: Record<number, number[]> = { 6: [0, 1, 3, 4, 6, 8], 7: [0, 1, 3, 4, 5, 6, 8], 8: [0, 1, 2, 3, 4, 5, 6, 8] };
const tallSlots = (count: number) => TALL_FILL[count] ?? TALL_SLOTS.map((_, i) => i).slice(0, count);
const TALL_MID = { left: 220, top: 290, width: 320, height: 280 };
const TALL_BET = (slot: number) => {
  const [x, y] = TALL_SLOTS[slot];
  return slot === 0 ? { left: x + 100, top: y + 150, transform: 'translate(-50%, -50%)' }
    : slot === 4 || slot === 5 ? { left: x + 100, top: y - 24, transform: 'translate(-50%, -50%)' }
    : slot < 4 ? { right: TALL.w - x + 12, top: y + 104, transform: 'translateY(-50%)' }
    : { left: x + 212, top: y + 104, transform: 'translateY(-50%)' };
};
const TALL_FELT = (() => {
  const { w, top, bottom, a, b, r } = TALL, c = w / 2, far = bottom - b * (bottom - top) / (b - a);
  const pts = [[c - b, bottom], [c - a, top], [c + a, top], [c + b, bottom]], radii = [r, r * a / b, r * a / b, r];
  const at = (p: number[], q: number[], d: number) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [p[0] + (q[0] - p[0]) * d / l, p[1] + (q[1] - p[1]) * d / l]; };
  const f = (n: number) => +n.toFixed(2);
  const edge = pts.map((p, i) => {
    const s = at(p, pts[(i + 3) % 4], radii[i]), e = at(p, pts[(i + 1) % 4], radii[i]);
    return `${i ? 'L' : 'M'}${f(s[0])} ${f(s[1])}Q${p[0]} ${p[1]} ${f(e[0])} ${f(e[1])}`;
  }).join('') + 'Z';
  let grid = '';
  for (let k = -Math.ceil(b / 20); k <= Math.ceil(b / 20); k++) {
    const x = (y: number) => f(c + 20 * k * (y - far) / (bottom - far));
    grid += `M${x(top)} ${top}L${x(bottom)} ${bottom}`;
  }
  for (let y = bottom; y > top; y -= 15 * (y - far) / (bottom - far)) grid += `M0 ${f(y)}H${w}`;
  return { edge, grid };
})();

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

