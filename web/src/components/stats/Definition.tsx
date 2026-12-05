'use client';

import { MUTED } from '@/lib/tokens';

export function Definition({ children }: { children: React.ReactNode }) {
  return <p className="mb-s2 text-body leading-snug [contain:inline-size]" style={{ color: MUTED }}>{children}</p>;
}
