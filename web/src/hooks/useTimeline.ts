'use client';

import { useEffect, useState } from 'react';
import { API_URL } from '@/lib/api';
import { type Timeline, parse } from '@/lib/timeline';

export function useTimeline(refreshKey?: number): Timeline | null {
  const [tl, setTl] = useState<Timeline | null>(null);
  useEffect(() => {
    if (refreshKey === undefined) return;
    let cancelled = false;
    fetch(`${API_URL}/api/stats/timeline`, { cache: 'no-cache' })
      .then(res => { if (!res.ok) throw new Error(`timeline ${res.status}`); return res.json(); })
      .then(j => { if (!cancelled) setTl(parse(j)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [refreshKey]);
  return tl;
}
