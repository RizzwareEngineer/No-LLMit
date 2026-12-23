import BandTable from '@/components/BandTable';
import { modelColor } from '@/lib/families';
import { figureEms } from '@/lib/format';
import { band, series } from '@/lib/series';
import { type ModelStats, ciHalf, netColor, signed } from '@/lib/stats';
import { niceTicks, tickText } from '@/lib/ticks';
import { AXIS, GRID, MUTED, MUTED_RGBA, ZERO_LINE } from '@/lib/tokens';
import { TYPE } from '@/lib/type';

const TITLE = 'Big blinds won';
const widthOf = (text: string) => figureEms(text) * TYPE.body;

export default function ModelChart({ m }: { m: ModelStats }) {
  const rows = series(m, 'bb').map(([n, v]): [number, number, number] => [n, v, band(m, n)]);
  if (!rows.length) return <p className="text-body" style={{ color: MUTED }}>No hands played yet.</p>;

  const [x0, x1, last] = [rows[0][0], rows.at(-1)![0], rows.at(-1)![1]];
  const [low, high] = [Math.min(0, ...rows.map(([, v, half]) => v - half)), Math.max(0, ...rows.map(([, v, half]) => v + half))];
  const air = (high - low) * 0.06 || 1;
  const [y0, y1] = [low - air, high + air];
  const left = (n: number) => `${((n - x0) / (x1 - x0 || 1)) * 100}%`;
  const top = (v: number) => `${((y1 - v) / (y1 - y0)) * 100}%`;
  const line = (pts: number[][]) => pts.map(([n, v], i) => `${i ? 'L' : 'M'}${n},${-v}`).join('');
  const values = niceTicks(y0, y1, 8).filter(t => t >= y0 && t <= y1);
  const hands = niceTicks(x0, x1, 4, true).filter(t => t >= x0 && t <= x1);
  const shaded = ciHalf(m) !== null;

  return (
    <>
      <div role="img" aria-label={`${TITLE} over hands played. ${m.name} ${signed(last)} bb after ${m.hands} hands.${shaded ? ` Shaded: 95% band for ${m.name}.` : ''}`} className="text-body leading-5 tabular-nums" style={{ color: MUTED_RGBA }}>
        <div className="mb-s2 font-semibold">{TITLE}</div>
        <div className="relative h-60 border-l" style={{ borderColor: GRID, marginLeft: Math.max(...values.map(t => widthOf(tickText(t)))) + 10, marginRight: Math.max(widthOf(signed(last)) + 12, widthOf(tickText(x1)) / 2) }}>
          {values.map(t => (
            <div key={t} className="absolute inset-x-0 border-t" style={{ top: top(t), borderColor: t === 0 ? ZERO_LINE : GRID }}>
              <span className="absolute right-full mr-s2 -translate-y-1/2">{tickText(t)}</span>
            </div>
          ))}
          {hands.map(t => (
            <div key={t} className="absolute top-full h-1 border-l" style={{ left: left(t), borderColor: AXIS }}>
              <span data-hand-mark className="absolute top-1 -translate-x-1/2">{tickText(t)}</span>
            </div>
          ))}
          <svg className="absolute inset-0 size-full overflow-visible" viewBox={`${x0} ${-y1} ${x1 - x0 || 1} ${y1 - y0}`} preserveAspectRatio="none">
            {shaded && <path d={`${line(rows.map(([n, v, half]) => [n, v + half]))}${line(rows.map(([n, v, half]) => [n, v - half]).reverse()).replace('M', 'L')}Z`} fill={modelColor(m.name)} opacity={0.14} />}
            <path d={line(rows)} fill="none" stroke={modelColor(m.name)} strokeWidth={3} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <span data-last-value className="absolute left-full ml-s2 -translate-y-1/2 font-semibold" style={{ top: top(last), color: netColor(last) }}>{signed(last)}</span>
        </div>
        <div className="mt-s6 text-center font-semibold">Hands played</div>
      </div>
      {shaded && <p className="mt-s2 text-body" style={{ color: MUTED }}>Shaded: 95% band</p>}
      <BandTable caption={`${m.name}: ${TITLE} with 95% band`} unit="bb" rows={rows} text={signed} />
    </>
  );
}
