import { type HandTick, type ValueTicks, glidingHandTicks, movingHandTicks, nextValueTicks, tickText } from '@/lib/ticks';
import { AXIS, GRID, MUTED_RGBA, ZERO_LINE } from '@/lib/tokens';
import type { Frame } from './frame';
import type { Picture } from './picture';
import { useSinceLast } from './useSinceLast';

const FADE_MS = 600;
const NO_TICKS: ValueTicks = { step: 0, shown: [], leaving: [] };

function handTicks(frame: Frame, { window, from, to, mix, hands: [first], zoomed, scene: { replaying } }: Picture): HandTick[] {
  const ticks = replaying || zoomed ? movingHandTicks(window, first, frame.handMarks, replaying) : glidingHandTicks(from, to, window, first, frame.handMarks, mix);
  const roomRight = ({ hand }: HandTick) => (frame.right - frame.x(hand) - tickText(hand).length * frame.text * 0.31) / 12;
  return ticks.map(t => ({ ...t, opacity: t.opacity * Math.min(1, Math.max(0, roomRight(t))) })).filter(t => t.opacity > 0.01);
}

export function Axes({ frame, picture, title }: { frame: Frame; picture: Picture; title: string }) {
  const { text, left, right, bottom, x, y, heights: [low, high] } = frame;
  const [values] = useSinceLast(NO_TICKS, was => nextValueTicks(was, frame.heights, (text * 1.3 * (high - low || 1)) / frame.height));
  const fadeAtEdge = (value: number) => Math.max(0, Math.min(1, ...[value - low, high - value].map(d => d / ((high - low) * 0.02 || 1))));
  const label = { fontSize: text, fill: MUTED_RGBA, className: 'tabular-nums' };
  return (
    <>
      <text x={0} y={text} {...label} fontWeight={600}>{title}</text>
      <text x={left + frame.width / 2} y={frame.full.height - 4} textAnchor="middle" {...label} fontWeight={600}>Hands played</text>
      {[...values.shown, ...values.leaving].map(value => (
        <g key={value} opacity={fadeAtEdge(value)}>
          <g className={`transition-opacity starting:opacity-0 ${values.shown.includes(value) ? '' : 'opacity-0'}`} style={{ transitionDuration: `${FADE_MS}ms` }}>
            <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke={value === 0 ? ZERO_LINE : GRID} />
            <text x={left - 6} y={y(value)} dy="0.32em" textAnchor="end" {...label} fontWeight={400}>{tickText(value)}</text>
          </g>
        </g>
      ))}
      <line x1={left} x2={left} y1={frame.top} y2={bottom} stroke={GRID} />
      {handTicks(frame, picture).map(({ hand, opacity }) => (
        <g key={hand} opacity={opacity}>
          <line x1={x(hand)} x2={x(hand)} y1={bottom} y2={bottom + 4} stroke={AXIS} />
          <text x={x(hand)} y={bottom + text + 6} textAnchor="middle" {...label} fontWeight={400}>{tickText(hand)}</text>
        </g>
      ))}
    </>
  );
}
