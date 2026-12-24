export function StatsMessage({ error }: { error: string | null }) {
  return (
    <p className="text-body text-muted" role="status">
      {error ? `Stats are unavailable right now (${error}). Try again in a minute.` : 'Stats are loading…'}
    </p>
  );
}
