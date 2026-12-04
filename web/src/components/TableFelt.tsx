"use client";

import Card from "@/components/Card";
import NumberFlow from '@number-flow/react';
import { CircleNotch, Moon } from "@phosphor-icons/react";
import { ChipColumns, useFar } from "@/components/StackGlyph";
import { Held } from "@/components/ui";
import { FELT_ROOM, topChip } from "@/lib/chips";
import { SPACE } from "@/lib/spacing";
const FAR_TEXT = { maxWidth: 'calc(var(--lod-o) * 8em)', marginLeft: 'calc(var(--lod-o) * var(--spacing-s2))', overflow: 'hidden' } as const;
const NEAR_TEXT = { marginLeft: SPACE.s2 } as const;
import { pageTo } from "@/components/Section";
import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import { BOARD_DROP, BOARD_MS, type BoardFrame, type SlotPhase } from "@/lib/boardDeal";
import { Deck } from "@/components/TableMotion";
import type { DeckPhase } from "@/lib/tableMotion";
import { TableNoticePayload } from "@/lib/api";
import type { ButtonDetermination } from "@/lib/stream";
import { useSecondsDraw } from "@/hooks/useSecondsDraw";
import { amountParts, formatAmount, useAmountTexts, useBigBlind } from "@/lib/amounts";
import { BLUE } from "@/lib/stats";
import { formatDuration, formatLocalTime } from "@/lib/time";
import { useFillIn } from "@/lib/boxes";
import { DECK } from "@/lib/phoneTable";
import { CARD_CLASS, useCardSize } from "@/lib/tableSwitches";
import { isDraftA, isPhone } from "@/lib/layout";
const noSub = () => () => {};
import { arrivedDealAt } from "@/lib/stream";

interface WinnerDisplay {
  name: string;
  amount: number;
  handDesc: string;
}

export interface FeltBet {
  seat: number;
  side: 'top' | 'bottom' | 'left' | 'right';
  at: number;
  amount: number;
}

interface TableFeltProps {
  cards: string[];
  pot: number;
  betsOut?: number;
  bets?: FeltBet[];
  winners?: WinnerDisplay[];
  nextDealAt?: number | null;
  buttonDetermination?: ButtonDetermination | null;
  notice?: TableNoticePayload | null;
  deck?: DeckPhase | null;
  blank?: boolean;
  compact?: boolean;
  plain?: boolean;
  fillIn?: boolean;
  view?: string | null;
  board?: BoardFrame & { dealing: boolean };
  runOut?: boolean;
}

const BACK = 'rounded card-back shadow-[0_0_0_1px_rgba(255,255,255,0.85),0_1px_2px_rgba(15,15,15,0.25)]';
const HALF = BOARD_MS.flip / 2000;

function BoardSlot({ i, card, phase, turning, cls }: { i: number; card?: string; phase: SlotPhase; turning: boolean; cls: string }) {
  const face = phase === 'up' ? 'up' : phase === 'hidden' || !card ? undefined : 'down';
  return (
    <div data-board-slot={i} data-face={face} data-phase={phase} className={`relative shrink-0 ${cls}`} style={{ perspective: 600 }}>
      {phase === 'flying' && <motion.div className={`absolute inset-0 ${BACK}`} initial={{ y: -BOARD_DROP, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: BOARD_MS.flight / 1000, ease: [0.2, 0.7, 0.3, 1] }} />}
      {phase === 'down' && <div className={`absolute inset-0 ${BACK}`} />}
      {phase === 'up' && card && (turning ? <>
        <motion.div className={`absolute inset-0 ${BACK}`} initial={{ rotateY: 0 }} animate={{ rotateY: 90 }} transition={{ duration: HALF, ease: 'easeIn' }} />
        <motion.div className="absolute inset-0" initial={{ rotateY: -90 }} animate={{ rotateY: 0 }} transition={{ duration: HALF, delay: HALF, ease: 'easeOut' }}>
          <Card value={card} className={cls} />
        </motion.div>
      </> : <div className="absolute inset-0"><Card value={card} className={cls} /></div>)}
    </div>
  );
}

function RunOutPill() {
  return (
    <div data-run-out data-lod-text role="status" className="flex items-center gap-s2 rounded-full bg-white px-s3 py-s1 text-small leading-4 font-bold uppercase tracking-wider whitespace-nowrap"
      style={{ color: 'rgb(55, 53, 47)', boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}>
      <span aria-hidden className="size-2 rounded-full" style={{ background: 'rgb(235, 87, 87)' }} />
      All-in · no more betting
    </div>
  );
}

function TableNoticeCard({ notice, className = '' }: { notice: TableNoticePayload; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const reopens = notice.reopensAt ? new Date(notice.reopensAt) : null;
  const headline = notice.kind === 'closed' ? 'Table closed.' : notice.message;
  return (
    <div
      role="status"
      data-lod-text
      className={`flex flex-col items-center gap-s1 bg-white px-s4 py-s3 rounded text-center max-w-[360px] ${className}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', color: 'rgb(55, 53, 47)' }}
    >
      <div className="flex items-center gap-s2 text-body font-bold">
        <Moon size={14} weight="bold" aria-hidden />
        {headline}
      </div>
      {(reopens || headline !== notice.message) && (
        <div className="text-body">
          {reopens
            ? <>Reopens at {formatLocalTime(reopens)} your time (in {formatDuration(reopens.getTime() - now)}).</>
            : notice.message}
        </div>
      )}
      <button type="button" onClick={() => pageTo('about', isPhone())} className="text-small text-left cursor-pointer hover:underline" style={{ color: BLUE }}>
        What is this? About No-LLMit
      </button>
    </div>
  );
}

export function BetStack({ seat, amount, style, compact }: { seat: number; amount: number; style: CSSProperties; compact?: boolean }) {
  const bb = useBigBlind();
  const far = useFar() && !compact;
  const texts = useAmountTexts(amount);
  if (amount <= 0) return null;
  const text = formatAmount(amount, bb);
  return (
    <div data-bet={seat} className={`absolute flex items-center ${compact ? '' : 'max-md:hidden'}`} style={style} title={`Bet ${text}`}>
      <ChipColumns amount={compact ? topChip(amount) : amount} room={FELT_ROOM} />
      <span data-lod-text className="text-small font-bold tabular-nums leading-5 whitespace-nowrap" style={{ color: 'rgb(55, 53, 47)', ...(far ? FAR_TEXT : compact ? { marginLeft: SPACE.s1 } : NEAR_TEXT) }}>
        <Held now={text} all={texts} align="start" nowProps={{ 'data-chips': amount }} />
      </span>
    </div>
  );
}

export const GRID: CSSProperties = {
  backgroundImage: 'linear-gradient(to right, rgba(0,0,0,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.03) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
};

const EDGE: Record<FeltBet['side'], (at: number) => CSSProperties> = {
  top: at => ({ top: 8, left: `${at * 100}%`, transform: 'translateX(-50%)' }),
  bottom: at => ({ bottom: 8, left: `${at * 100}%`, transform: 'translateX(-50%)' }),
  left: at => ({ left: 10, top: `${at * 100}%`, transform: 'translateY(-50%)' }),
  right: at => ({ right: 10, top: `${at * 100}%`, transform: 'translateY(-50%)' }),
};

export default function TableFelt({ 
  cards, 
  pot, 
  betsOut = 0,
  bets,
  winners = [],
  nextDealAt = null,
  buttonDetermination,
  notice,
  deck,
  blank = false,
  compact = false,
  plain = false,
  fillIn = true,
  view,
  board,
  runOut = false,
}: TableFeltProps) {
  const bb = useBigBlind(), size = useCardSize(), still = useSyncExternalStore(noSub, isDraftA, () => false);
  const potIn = amountParts(pot, bb);
  const far = useFar() && !compact;
  const potTexts = useAmountTexts(pot), collectedTexts = useAmountTexts(Math.max(0, pot - betsOut));
  const [potView, setPotView] = useState(view);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setPotView(view), [view]);
  const collected = Math.max(0, pot - betsOut);
  const showButtonDetermination = buttonDetermination && buttonDetermination.cards.length > 0;
  const ref = useRef<HTMLDivElement>(null);
  const [fill] = useState(fillIn);
  useFillIn(ref, fill && !blank);
  const [live, setLive] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (!blank) setLive(true); }, [blank]);
  const [entered, setEntered] = useState({ view, keys: new Set<string>() });
  if (view !== entered.view) setEntered({ view, keys: new Set([...cards.map((c, i) => `${c}-${i}`), ...(buttonDetermination?.cards ?? []).map((bc, i) => `b${i}-${bc.card}`)]) });
  if (entered.keys.size && !cards.length && !buttonDetermination?.cards.length) setEntered({ view, keys: new Set() });
  const rises = (key: string) => live && !entered.keys.has(key);
  const cls = CARD_CLASS[size];

  const countBox = useRef<HTMLElement>(null), countText = useRef<HTMLSpanElement>(null);
  useSecondsDraw(nextDealAt ? now => arrivedDealAt(nextDealAt) - now : null, s => {
    if (s === null || !countText.current || !countBox.current) return;
    countText.current.textContent = `${s}s`;
    countBox.current.style.visibility = s > 0 ? '' : 'hidden';
  }, true, countBox, nextDealAt && arrivedDealAt(nextDealAt));
  return (
    <div 
      ref={ref}
      data-felt
      className={`relative flex flex-col items-center w-full h-full ${compact ? 'justify-start' : `justify-center gap-s3 ${bets ? 'pt-[44px] pb-s3' : 'py-s2'}`} ${blank ? '[&>*]:invisible' : ''}`}
      style={compact || plain ? undefined : GRID}
    >
      {bets?.map(b => <BetStack key={b.seat} seat={b.seat} amount={b.amount} style={EDGE[b.side](b.at)} />)}


      <div className={`${compact ? 'h-[30px]' : 'h-[74px]'} w-full flex items-start justify-center`}>
        {winners.length > 0 && compact ? (
          <div data-pot className={`h-[30px] max-w-[220px] px-s3 flex items-center gap-s1 bg-(--win-tint) border border-(--win) text-small leading-4 whitespace-nowrap`}>
            <span className="text-(--win) font-bold truncate">{winners[0].name}</span>
            <span data-chips={winners[0].amount} className="text-(--win) tabular-nums">+{formatAmount(winners[0].amount, bb)}</span>
            {winners.length > 1 && <span className="text-(--win)">+{winners.length - 1}</span>}
          </div>
        ) : winners.length > 0 ? (
          <div data-pot data-lod-text data-win className="relative z-10 flex flex-col items-center bg-(--win-tint) border border-(--win) overflow-hidden p-s2 px-s3 max-w-full">
            {winners.slice(0, 1).map((w, i) => (
              <div key={i} className="text-center">
                <span className="text-(--win) font-bold text-small leading-4">{w.name}</span>
                <span data-chips={w.amount} className="text-(--win) text-small leading-4 whitespace-nowrap tabular-nums"> +{formatAmount(w.amount, bb)}</span>
                <div className="text-(--win) text-small truncate">{w.handDesc}</div>
              </div>
            ))}
            {winners.length > 1 && (
              <span className="text-(--win) text-small">+{winners.length - 1} more</span>
            )}
          </div>
        ) : (
          <div data-pot={compact || undefined} data-lod-potcol className={`flex flex-col items-center ${compact ? '' : 'gap-s3'}`}>
            <div data-chips={pot} data-lod-pot className={`flex flex-row items-center gap-s2 bg-white border-2 border-(--ink) shadow-sm ${compact ? 'h-[30px] px-s3' : 'p-s2 px-s4'}`} aria-label={`Pot ${formatAmount(pot, bb)}`}>
              <div data-lod-text data-lod-pot-label className={`caps ${compact ? '' : 'leading-4'}`}>POT</div>
              <div className={`${compact ? 'text-body leading-5' : 'text-title leading-7'} relative grid justify-items-center text-(--ink) font-bold tabular-nums`}>
                {potTexts.map(t => <span key={t} aria-hidden className="whitespace-nowrap" style={{ gridArea: '1 / 1', visibility: 'hidden' }}>{t}</span>)}
                <span className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap"><NumberFlow animated={!still && view === potView} value={potIn.value} format={potIn.format} suffix={potIn.suffix} locales="en-US" /></span>
              </div>
            </div>
            {!compact && <div data-pot className={`flex items-end h-[18px] ${collected > 0 ? '' : 'invisible'}`} aria-hidden={collected <= 0} title="Chips collected so far">
              <ChipColumns amount={collected} room={FELT_ROOM} />
              <span data-lod-text className="text-small font-bold tabular-nums leading-5 whitespace-nowrap" style={{ color: 'rgb(55, 53, 47)', ...(far ? FAR_TEXT : NEAR_TEXT) }}>
                <Held now={formatAmount(collected, bb)} all={collectedTexts} nowProps={{ 'data-chips': collected }} />
              </span>
            </div>}
          </div>
        )}
      </div>

      <div data-felt-cards className={`flex items-center ${compact ? 'relative z-10 mt-s1 h-[42px] gap-s1' : 'gap-s2 min-h-[70px]'}`}>
        {notice ? (
          <TableNoticeCard notice={notice} className={compact ? '' : '-my-s3'} />
        ) : showButtonDetermination ? (
          <div className="flex flex-col items-center gap-s2">
            <div className={`flex gap-s1 justify-center${plain ? ' flex-wrap' : ''}`}>
              {buttonDetermination.cards.map((bc, i) => (
                <div key={i} className="flex flex-col items-center gap-s1">
                  <Card value={bc.card} className={cls} rise={rises(`b${i}-${bc.card}`)} />
                  <span data-lod-text className="text-small text-gray-600 truncate max-w-[40px]">{bc.playerName.split(' ')[0]}</span>
                </div>
              ))}
            </div>
            {buttonDetermination.isComplete && buttonDetermination.winnerName && (
              <div data-lod-text className="bg-amber-100 border border-amber-500 px-s3 py-s1 rounded animate-pulse">
                <span className="text-amber-700 font-bold text-small leading-4">
                  🎯 {buttonDetermination.winnerName} gets the button!
                </span>
              </div>
            )}
          </div>
        ) : (
          <>
            {!deck && board && (
              <div data-board className={`relative flex items-center ${compact ? 'gap-s1' : 'gap-s2'}`}>
                {board.slots.map((phase, i) => <BoardSlot key={`${i}-${cards[i] ?? ''}`} i={i} card={cards[i]} phase={phase} turning={board.turning.includes(i)} cls={cls} />)}
              </div>
            )}
            {!deck && !board && cards.map((card, i) => (
              <Card key={`${card}-${i}`} value={card} className={cls} rise={rises(`${card}-${i}`)} />
            ))}
            {deck && (compact ? <div className="relative" style={{ top: DECK.top + 2, width: DECK.w, height: DECK.h }}><Deck phase={deck} /></div> : <Deck phase={deck} />)}
          </>
        )}
      </div>

      {compact ? (
        <div className="h-[36px] mt-s1 flex flex-col items-center text-small leading-[18px] whitespace-nowrap" style={{ color: 'rgb(55, 53, 47)' }}>
          {winners[0]?.handDesc && <span className="max-w-[240px] truncate text-(--win)">{winners[0].handDesc}</span>}
          {nextDealAt !== null && <span ref={countBox}>Next hand in <span ref={countText} className="font-bold tabular-nums" /></span>}
          {nextDealAt === null && runOut && <span data-run-out className="max-w-[136px] whitespace-normal text-center font-bold uppercase tracking-wider text-small leading-[14px]">All-in · no more betting</span>}
        </div>
      ) : (
      <div className="h-[32px] flex items-center">
      {nextDealAt === null && runOut && <RunOutPill />}
      {nextDealAt !== null && (
        <div ref={el => { countBox.current = el; }} data-lod-text
          className="flex items-center gap-s2 bg-white px-s4 py-s2 rounded"
          style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}
        >
          <CircleNotch size={14} className="animate-spin" style={{ color: BLUE }} />
          <span className="text-small" style={{ color: 'rgb(55, 53, 47)' }}>
            Next hand in <span ref={countText} className="font-bold tabular-nums" />
          </span>
        </div>
      )}
      </div>
      )}
    </div>
  );
}
