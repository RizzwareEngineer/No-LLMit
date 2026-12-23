import { useEffect, useMemo, useReducer, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { whyFirst, whyShownAfter, type WhyChange, type WhyPlay, type WhyShown } from '@/components/about/whyPlay';
import { applyTables, arrive, type TableView, type Tables } from '@/lib/stream';
import { useTabVisible } from '@/lib/visible';
import { whyBeats, whyFrames, whyHands, whyPicks, type Beat, type WhyExamples, type WhyHand, type WhyPick } from '@/lib/whyReplay';

type Hands = { picks: WhyPick[]; hands: WhyHand[]; beats: Beat[][] };

async function loadHands(): Promise<Hands> {
  const examples = (await (await fetch('/why-hands.json')).json()) as WhyExamples, hands = whyHands(examples);
  return { picks: whyPicks(examples.picks), hands, beats: hands.map(whyBeats) };
}

function useHands(wanted: boolean): Hands | 'failed' | null {
  const [hands, setHands] = useState<Hands | 'failed' | null>(null);
  const [asked, setAsked] = useState(wanted);
  if (wanted && !asked) setAsked(true);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    loadHands().catch(() => 'failed' as const).then(h => { if (live) setHands(h); });
    return () => { live = false; };
  }, [asked]);
  return hands;
}

function tableAt(hand: WhyHand, beat: Beat): TableView {
  const now = Date.now(), tables = whyFrames(hand, beat).reduce<Tables>((t, frame) => applyTables(t, frame, now), {});
  arrive(tables);
  return tables[hand.table];
}

const partOf = ({ hands, beats }: Hands, play: WhyPlay) => ({ play, hand: hands[play.hand], beats: beats[play.hand], beat: beats[play.hand][play.beat] });

export function useWhyReplay(wanted: boolean, on: boolean) {
  const loaded = useHands(wanted), all = loaded === 'failed' ? null : loaded;
  const reduce = !!useReducedMotion();
  const watched = useTabVisible() && on;
  const [changed, send] = useReducer((s: WhyShown | null, e: WhyChange) => all && whyShownAfter(s ?? whyFirst(all.beats, reduce), e, all.beats, reduce), null);
  const shown = all && (changed ?? whyFirst(all.beats, reduce));
  const now = all && shown && partOf(all, shown.play), hand = now?.hand, beat = now?.beat, round = shown?.round;
  const table = useMemo(() => (hand && beat ? tableAt(hand, beat) : null), [hand, beat]);
  const runs = !!shown?.play.playing && watched && !reduce && !shown.lifting && !shown.next;
  useEffect(() => {
    if (!runs || !beat) return;
    const t = setTimeout(() => send({ kind: 'elapsed' }), beat.ms);
    return () => clearTimeout(t);
  }, [runs, beat, round]);
  return {
    failed: loaded === 'failed',
    replay: all && shown && now && table ? { ...shown, ...now, picks: all.picks, chosen: shown.next ? partOf(all, shown.next.play) : now, table, watched, reduce, send } : null,
  };
}
export type WhyReplay = NonNullable<ReturnType<typeof useWhyReplay>['replay']>;
