import { useId, useRef } from 'react';
import { motion } from 'motion/react';
import { MUTED, TEXT } from '@/lib/tokens';
import { Axes } from './Axes';
import { EndLabels, type Focus } from './EndLabels';
import { type Frame, type Size, frameOf, lineEnd, placeLabels } from './frame';
import { type Drawn, LAYOUT_GLIDE } from './glide';
import { useFont, widestLabel } from './labelWidth';
import { Lines, Tips } from './LinesAndTips';
import { Crosshair, Tooltip, spokenHand } from './PointedHand';
import type { Picture } from './picture';
import { markLook } from './race';
import { type Units, wholeNumber } from './units';
import { useBurstAndSound, useLabelSwaps, useShakeAndPop } from './useOvertakeEffects';
import { usePointedHand } from './usePointedHand';
import { useRace } from './useRace';
import { type Zoom, useZoomGestures } from './useZoom';

const onButton = (e: React.MouseEvent) => !!(e.target as Element).closest('button');
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

function ResetZoom({ onClick }: { onClick: () => void }) {
  return (
    <button onPointerMove={stop} onPointerDown={stop} onDoubleClick={stop} onClick={onClick} className="rounded border px-s2 py-px font-semibold hover:bg-[rgba(55,53,47,0.06)]" style={{ borderColor: 'rgba(55, 53, 47, 0.16)', color: TEXT, background: 'white' }}>
      Reset zoom
    </button>
  );
}

export function Plot({ picture, size, words, zoom, focus, mini }: {
  picture: Picture; size: Size; words: { units: Units; about: string; empty: string }; zoom: Zoom; focus: Focus; mini: boolean;
}) {
  const plot = useRef<HTMLDivElement>(null), burstLayer = useRef<HTMLDivElement>(null), clip = useId();
  const { lines, whole, hands, window, heights } = picture, { box, width, height, scale, text } = size;
  const font = useFont(plot), frame = frameOf(size, widestLabel(lines, size, font), window, heights);
  const endsIn = (drawn: Drawn[], f: Frame) => drawn.map(l => lineEnd(f, l, whole.won.get(l.name)![0][0], wholeNumber));
  const { race, seconds, still, racers, ends: ordered } = useRace(
    picture, endsIn(lines, frame), (0.5 * (heights[1] - heights[0])) / (frame.height || 1),
    (drawn, shown) => endsIn(drawn, frameOf(size, widestLabel(drawn, size, font), shown, heights)),
  );
  const ends = placeLabels(frame, ordered);
  useShakeAndPop(plot, race);
  useBurstAndSound(burstLayer, race.overtakes, ends, racers);
  useLabelSwaps(plot, ends, frame.label.height, still);

  const { pointed, name: nearest, point, leave, step } = usePointedHand(frame, hands, lines, whole.won);
  const wanted = nearest ?? focus.pointed, hot = lines.some(l => l.name === wanted) ? wanted : undefined;
  const { glow } = markLook(race.mark, seconds);
  const labelLight = (name: string) => (hot ? (name === hot ? 1 : 0.45) : glow > 0 && name !== race.mark!.winner ? 1 - 0.3 * glow : 1);

  const shareAt = (clientX: number) => {
    const at = plot.current!.getBoundingClientRect();
    return (((clientX - at.left) / at.width) * width - frame.left) / frame.width;
  };
  const pointAt = ({ clientX, clientY }: React.PointerEvent) => {
    const at = plot.current!.getBoundingClientRect();
    point(shareAt(clientX), ((clientY - at.top) / at.height) * height);
  };
  const gestures = useZoomGestures(plot, !mini, zoom, window, shareAt, leave);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return leave();
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    step(e.key === 'ArrowRight' ? 1 : -1, picture.band?.name ?? '');
  };
  const input: React.ComponentProps<typeof motion.div> = mini ? {} : {
    onPointerMove: e => { if (gestures.move(e)) pointAt(e); },
    onPointerDown: e => { if (gestures.down(e)) pointAt(e); },
    onPointerUp: gestures.up,
    onPointerCancel: gestures.up,
    onPointerLeave: e => { if (e.pointerType !== 'touch') leave(); },
    onDoubleClick: e => { if (!onButton(e)) zoom.set(null); },
    onKeyDown: keys,
    onBlur: leave,
    tabIndex: 0,
  };

  return (
    <div className="relative shrink-0" style={{ height: height * scale }}>
      <motion.div
        ref={plot}
        layout
        layoutDependency={`${mini}:${scale}:${box.width}:${box.height}`}
        transition={LAYOUT_GLIDE}
        className={`absolute outline-offset-2 ${zoom.window ? 'cursor-grab active:cursor-grabbing select-none' : ''}`}
        style={{ left: (box.width - width * scale) / 2, top: 0, width: width * scale, height: height * scale, touchAction: mini ? undefined : 'pan-y' }}
        role="group"
        aria-label={mini ? words.about : `${words.about} Left and right arrows step through the hands.`}
        {...input}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ width, height, transform: scale === 1 ? undefined : `scale(${scale})` }}>
          <svg className="absolute inset-0" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
            <defs><clipPath id={clip}><rect x={frame.left} y={frame.top - 2} width={frame.width} height={frame.height + 4} /></clipPath></defs>
            <Axes frame={frame} picture={picture} title={words.units.title} />
            <g clipPath={`url(#${clip})`}><Lines frame={frame} picture={picture} hot={hot} mark={race.mark} seconds={seconds} /></g>
            <Tips ends={ends} labelHeight={frame.label.height} hot={hot} />
            {pointed && <Crosshair frame={frame} pointed={pointed} hot={hot} />}
          </svg>
          {!lines.length && <p className="absolute inset-0 flex items-center justify-center text-body" style={{ color: MUTED }}>{words.empty}</p>}
          <EndLabels ends={ends} frame={frame} focus={focus} light={labelLight} mini={mini} onEnter={leave} />
          {zoom.window && (
            <div className="absolute flex items-center gap-s2 tabular-nums" style={{ right: size.right, top: 0, height: frame.top - 4, fontSize: text, color: MUTED }}>
              <ResetZoom onClick={() => zoom.set(null)} />
            </div>
          )}
          <div ref={burstLayer} aria-hidden className="absolute inset-0 pointer-events-none" />
          <div role="status" className="sr-only">{pointed && spokenHand(pointed, hot, words.units)}</div>
          {pointed && pointed.values.length > 0 && <Tooltip frame={frame} pointed={pointed} hot={hot} units={words.units} />}
        </div>
      </motion.div>
    </div>
  );
}
