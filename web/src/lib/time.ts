const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function formatLocalTime(date: Date): string {
  return timeFormat.format(date);
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'under a minute';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const twoDigits = (n: number) => n.toString().padStart(2, '0');

export function elapsedClock(startMs: number, nowMs: number) {
  const diff = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  return `${twoDigits(Math.floor(diff / 3600))}:${twoDigits(Math.floor((diff % 3600) / 60))}:${twoDigits(diff % 60)}`;
}
