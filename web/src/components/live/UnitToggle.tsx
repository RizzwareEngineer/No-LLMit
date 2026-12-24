'use client';

import { inBB } from '@/lib/amounts';
import { useStore } from '@/lib/store';

export default function UnitToggle() {
  const bb = useStore(inBB, false);
  return (
    <div role="group" aria-label="Amounts in" className="flex items-center h-ctl-sm rounded-ctl text-body bg-ink/6">
      {([['Chips', false], ['BB', true]] as const).map(([label, on]) => (
        <button
          key={label}
          type="button"
          onClick={() => inBB.set(on)}
          aria-pressed={bb === on}
          title={on ? 'Amounts in big blinds' : 'Amounts in chips'}
          className={`h-ctl-sm rounded-ctl px-s2 font-semibold ${bb === on ? 'bg-white text-ink shadow-panel!' : 'text-muted'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
