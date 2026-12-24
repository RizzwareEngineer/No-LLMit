import BandTable from '@/components/trends/BandTable';
import { curveOf } from './curve';
import { modelColor } from '@/lib/families';
import { signed } from '@/lib/format';
import { type ModelStats, NO_HANDS, netColor } from '@/lib/stats';

const TITLE = 'Big blinds won';

export default function ModelChart({ m }: { m: ModelStats }) {
  const curve = curveOf(m);
  if (!curve) return <p className="text-body text-muted">{NO_HANDS}</p>;
  const { points, values, hands, last, margins, viewBox, line, shade } = curve;
  return (
    <>
      <div role="img" aria-label={`${TITLE} over hands played. ${m.name} ${last.text} bb after ${m.hands} hands.${shade ? ` Shaded: 95% band for ${m.name}.` : ''}`} className="text-body leading-5 tabular-nums text-muted">
        <div className="mb-s2 font-semibold">{TITLE}</div>
        <div className="relative h-60 border-l border-grid" style={margins}>
          {values.map(({ at, text, place }) => (
            <div key={at} className={`absolute inset-x-0 border-t ${at === 0 ? 'border-zero' : 'border-grid'}`} style={{ top: place }}>
              <span className="absolute right-full mr-s2 -translate-y-1/2">{text}</span>
            </div>
          ))}
          {hands.map(({ at, text, place }) => (
            <div key={at} className="absolute top-full h-1 border-l border-axis" style={{ left: place }}>
              <span data-hand-mark className="absolute top-1 -translate-x-1/2">{text}</span>
            </div>
          ))}
          <svg className="absolute inset-0 size-full overflow-visible" viewBox={viewBox} preserveAspectRatio="none">
            {shade && <path d={shade} fill={modelColor(m.name)} opacity={0.14} />}
            <path d={line} fill="none" stroke={modelColor(m.name)} strokeWidth={3} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <span data-last-value className="absolute left-full ml-s2 -translate-y-1/2 font-semibold" style={{ top: last.place, color: netColor(last.value) }}>{last.text}</span>
        </div>
        <div className="mt-s6 text-center font-semibold">Hands played</div>
      </div>
      {shade && <p className="mt-s2 text-body text-muted">Shaded: 95% band</p>}
      <BandTable title={`${m.name}: ${TITLE}`} band={!!shade} unit="bb" rows={points} text={signed} />
    </>
  );
}
