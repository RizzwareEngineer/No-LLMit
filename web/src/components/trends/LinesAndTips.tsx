import { modelColor } from '@/lib/families';
import { type Frame, type PlacedEnd, pathOf, settledPath } from './frame';
import type { Drawn } from './glide';
import { trace } from './lines';
import type { Band, Picture } from './picture';
import { type Mark, markLook } from './race';

const GROW_FROM_CENTRE = { transformBox: 'fill-box', transformOrigin: 'center' } as const;

function allInEvLines({ allInEv, allInEvOn, whole, window, now }: Picture, hot: string | undefined): Drawn[] {
  const shown = hot && !allInEv.some(l => l.name === hot)
    ? [...allInEv, { name: hot, line: trace(whole.allInEv.get(hot)!, window, now), opacity: 1 }]
    : allInEv;
  return shown.filter(l => (allInEvOn || l.name === hot) && l.line.length);
}

function bandPath(frame: Frame, { points }: Band) {
  const edge = (side: 1 | -1) => points.map(([hand, value, half]): [number, number] => [hand, value + side * half]);
  return `${pathOf(frame, edge(1))}${pathOf(frame, edge(-1).reverse()).replace('M', 'L')}Z`;
}

export function Lines({ frame, picture, hot, mark, seconds }: { frame: Frame; picture: Picture; hot?: string; mark: Mark | null; seconds: number }) {
  const { band, settledAt } = picture;
  const { glow, opacity: markOpacity } = markLook(mark, seconds), winner = glow > 0 ? mark!.winner : null;
  const strong = (name: string) => name === hot || name === band?.name;
  const layer = ({ name }: Drawn) => (name === winner ? 3 : name === hot ? 2 : name === band?.name ? 1 : 0);
  const light = (name: string) => (hot ? (strong(name) ? 1 : 0.25) : winner && name !== winner ? 1 - 0.3 * glow : 1);
  const path = ({ name, line }: Drawn) => settledPath(frame, line, settledAt.get(name) ?? Infinity);
  return (
    <>
      {band && band.points.length > 0 && <path d={bandPath(frame, band)} fill={modelColor(band.name)} opacity={0.14} />}
      {allInEvLines(picture, hot).map(l => (
        <path key={`ev:${l.name}`} d={path(l)} fill="none" stroke={modelColor(l.name)} strokeWidth={1.5} strokeDasharray="5 4" opacity={(!hot || l.name === hot ? 0.7 : 0.2) * l.opacity} />
      ))}
      {[...picture.lines].sort((a, b) => layer(a) - layer(b)).map(l => (
        <path
          key={l.name}
          d={path(l)}
          fill="none"
          stroke={modelColor(l.name)}
          strokeWidth={strong(l.name) ? 3 : l.name === winner ? 2 + 1.5 * glow : 2}
          strokeLinejoin="round"
          opacity={light(l.name) * l.opacity}
        />
      ))}
      {mark && <circle cx={frame.x(mark.hand)} cy={frame.y(mark.value)} r={6} fill="white" stroke={modelColor(mark.winner)} strokeWidth={2.5} opacity={markOpacity} />}
    </>
  );
}

export function Tips({ ends, labelHeight, hot }: { ends: PlacedEnd[]; labelHeight: number; hot?: string }) {
  return ends.map(({ name, x, y, beyond, opacity, labelX, labelY }) => {
    const tip = { 'data-tip': name, fill: modelColor(name), stroke: 'white', strokeWidth: 1.5, style: GROW_FROM_CENTRE };
    return (
      <g key={name} opacity={(hot && hot !== name ? 0.3 : 1) * opacity}>
        {Math.abs(labelY - y) > labelHeight / 2 && <path d={`M${x},${y}L${labelX},${labelY}`} stroke={modelColor(name)} strokeWidth={1} strokeDasharray="2 2" fill="none" opacity={0.7} />}
        {beyond
          ? <path {...tip} d={`M${x},${y + beyond * 6}l-5,${-beyond * 9}h10z`} strokeLinejoin="round" />
          : <circle {...tip} cx={x} cy={y} r={3.5} />}
      </g>
    );
  });
}
