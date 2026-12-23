'use client';

import { useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import BandTable from '@/components/BandTable';
import { replayHand } from '@/lib/replay';
import { useReplay } from '@/lib/replayPlayer';
import { RATE_FROM, SCALE_FROM, settledFrom } from '@/lib/series';
import { type ModelStats, NO_HANDS, ciHalf } from '@/lib/stats';
import { type Timeline, syncAttrs } from '@/lib/timeline';
import { MUTED } from '@/lib/tokens';
import { FilterRow, FilterSheet } from './trends/FilterControls';
import { Legend } from './trends/Legend';
import { Plot } from './trends/Plot';
import { DEFAULTS, type Filters, choiceText, familyChoices, listModels, toggled } from './trends/filters';
import { LEGEND_HEIGHT, deskSize, phoneSize } from './trends/frame';
import { type Scene, drawLines, sceneOf } from './trends/glide';
import { type Line, lerp, linesOf, reaches, settledHands, withBand } from './trends/lines';
import { type View, bandInView, rangeInView, replayPace } from './trends/picture';
import { type Units, unitsOf } from './trends/units';
import { useBox } from './trends/useBox';
import { useGlide, useHeights, useJumps } from './trends/useMotion';
import { useZoom } from './trends/useZoom';
import { handsToShow, replayStart, replayWindow } from './trends/window';

const TileFilters = ({ text }: { text: string }) => text && <div className="-mt-s1 mb-s1 text-small truncate" style={{ color: MUTED }}>{text}</div>;

const hasBand = (m?: ModelStats) => !!m && ciHalf(m) !== null;

function aboutText({ title, name, text }: Units, shown: ModelStats[], won: Map<string, Line>, chosen?: ModelStats) {
  const results = shown.map(m => `${m.name} ${text(won.get(m.name)!.at(-1)![1])} ${name} after ${m.hands} hands`).join('; ');
  return `${title} over hands played. ${results}.${hasBand(chosen) ? ` Shaded: 95% band for ${chosen!.name}.` : ''}`;
}

const emptyText = (listed: ModelStats[], known: ModelStats[]) =>
  (listed.length ? 'Every line is switched off in the legend.' : known.length ? 'No model matches these filters.' : NO_HANDS);

export default function CumulativeChart({ models, everyone, mini = false, bigBlind, timeline, compact = false }: {
  models: ModelStats[];
  everyone: ModelStats[];
  mini?: boolean;
  bigBlind: number;
  timeline: Timeline | null;
  compact?: boolean;
}) {
  const area = useRef<HTMLDivElement>(null), box = useBox(area, !mini);
  const jumps = useJumps(area, !!timeline), still = !!useReducedMotion();
  const progress = useReplay(p => p), replaying = progress < 1;
  const [asked, setAsked] = useState(DEFAULTS);
  const [hidden, setHidden] = useState<string[]>([]);
  const [selected, select] = useState('');
  const [pointed, point] = useState<string>();
  const [legendHeight, setLegendHeight] = useState(LEGEND_HEIGHT);

  const { metric } = asked, units = unitsOf(metric);
  const known = useMemo(() => [...everyone, ...models], [everyone, models]);
  const scale = useMemo(() => ({ metric, bigBlind, timeline }), [metric, bigBlind, timeline]);
  const whole = useMemo(() => ({ won: linesOf(known, scale, false), allInEv: linesOf(known, scale, true) }), [known, scale]);
  const wonBy = (m: ModelStats) => whole.won.get(m.name)!;

  const field = { seated: models, everyone };
  const listed = listModels(asked, field, whole.won);
  const { hands, last } = handsToShow(listed.map(wonBy), asked.hands, replaying);
  const filters = { ...asked, hands: last };
  const zoom = useZoom(hands, !mini && !replaying);
  const on = listed.filter(m => !hidden.includes(m.name) && reaches(wonBy(m), hands));

  const replay = timeline && replaying ? replayPace(timeline, progress) : null;
  const now = replay?.now ?? lerp(...hands, progress);
  const scene = sceneOf(on.map(m => m.name), whole, filters, { hands, zoom: zoom.window, replaying });
  const firstStretch = replayStart(hands, scene.span);
  const windowOf = (s: Scene) => (s.replaying ? replayWindow([...s.lines.values()], hands[0], now, s.span, firstStretch) : s.window);
  const { start, ...glide } = useGlide(scene, windowOf, still, jumps);
  const drawn = (kind: 'lines' | 'allInEv') => drawLines(start[kind], scene[kind], glide.mix, glide.window, now);

  const longest = Math.max(0, ...on.map(m => m.hands)), settles = settledFrom(longest, compact ? RATE_FROM : SCALE_FROM);
  const settledAt = useMemo(() => settledHands(known, scale, settles), [known, scale, settles]);
  const lines = drawn('lines').filter(l => l.line.length && whole.won.has(l.name));
  const view: View = { scene, hands, now, ...glide, zoomed: !!zoom.window, lines, allInEv: drawn('allInEv'), allInEvOn: asked.allInEv, whole, settledAt };

  const chosen = on.find(m => m.name === selected), band = chosen ? bandInView(view, chosen, scale) : null;
  const picture = { ...view, heights: useHeights(rangeInView(view, !compact, replay), still, jumps), band };

  const change = (to: Partial<Filters>) => { setAsked({ ...asked, ...to }); if ('hands' in to) zoom.set(null); };
  const choices = { filters, change, families: familyChoices(asked, field), lastHand: hands[1], everyoneKnown: everyone.length > 0 };
  const shown = lines.map(l => known.findLast(m => m.name === l.name)!);
  const words = { units, about: aboutText(units, shown, whole.won, chosen), empty: emptyText(listed, known) };
  const legend = listed.map(({ name }) => ({ name, on: !hidden.includes(name), inView: shown.some(m => m.name === name) }));
  const size = (compact ? phoneSize : deskSize)(box, mini ? 0 : legendHeight);
  return (
    <div className="flex-1 min-h-0 flex flex-col" {...syncAttrs(timeline, timeline && replayHand(progress, timeline.hands))}>
      {mini ? <TileFilters text={choiceText(filters)} /> : compact ? <FilterSheet choices={choices} /> : <FilterRow choices={choices} />}
      <div ref={area} className={`relative w-full flex-1 flex flex-col ${mini ? 'min-h-[100px]' : 'min-h-[160px]'}`}>
        <Plot picture={picture} size={size} words={words} zoom={zoom} focus={{ selected, select, pointed, point }} mini={mini} />
        {!mini && listed.length > 0 && (
          <Legend lines={legend} onToggle={name => setHidden(toggled(hidden, name))} onPoint={point} onHeight={compact ? setLegendHeight : undefined} />
        )}
      </div>
      {chosen && <BandTable title={`${chosen.name}: ${units.title}`} band={hasBand(chosen)} unit={units.name} rows={withBand(chosen, wonBy(chosen), scale)} text={units.text} />}
    </div>
  );
}
