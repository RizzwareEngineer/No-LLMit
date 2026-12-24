import { Warning } from '@phosphor-icons/react';

export function SmallSampleNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-s4 flex items-start gap-s2 rounded p-s2 text-body bg-warning/12 text-ink">
      <Warning size={16} weight="bold" className="relative top-0.5 shrink-0 text-warning-text" aria-hidden />
      {children}
    </p>
  );
}

export function StatsMessage({ error }: { error: string | null }) {
  return (
    <p className="text-body text-muted" role="status">
      {error ? `Stats are unavailable right now (${error}). Try again in a minute.` : 'Stats are loading…'}
    </p>
  );
}
