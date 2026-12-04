import { Warning } from '@phosphor-icons/react';
import { MUTED, TEXT } from '@/lib/tokens';

export function SmallSampleNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-s4 flex items-start gap-s2 rounded p-s2 text-body" style={{ background: 'rgba(203, 145, 47, 0.12)', color: TEXT }}>
      <Warning size={16} weight="bold" className="shrink-0 mt-0.5" style={{ color: 'rgb(140, 95, 20)' }} aria-hidden />
      {children}
    </p>
  );
}

export function StatsMessage({ error }: { error: string | null }) {
  return (
    <p className="text-body" style={{ color: MUTED }} role="status">
      {error ? `Stats are unavailable right now (${error}). Try again in a minute.` : 'Stats are loading…'}
    </p>
  );
}
