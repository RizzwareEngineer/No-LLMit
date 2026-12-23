'use client';

import { useCallback, useEffect, useState } from 'react';
import { late } from '@/lib/late';
import { closeModel, forgetModel, useModelView } from '@/lib/modelView';
import type { StatsResponse } from '@/lib/stats';
import { useStore } from '@/lib/store';
import { SHADOW, TEXT } from '@/lib/tokens';

const sheet = late(() => import('@/components/ModelDrawer').then(m => m.default));
const loaded = { get: () => sheet.View, subscribe: sheet.subscribe };
const NOTICE_MS = 6000;

function useModelSheet() {
  const name = useModelView(), View = useStore(loaded, null);
  const [opened, setOpened] = useState(false), [failed, setFailed] = useState(false);
  if (name && View && !opened) setOpened(true);
  useEffect(() => { forgetModel(); }, []);
  useEffect(() => {
    if (!name || View) return;
    let live = true;
    sheet.load().catch(() => { if (live) { setFailed(true); closeModel(); } });
    return () => { live = false; };
  }, [name, View]);
  useEffect(() => {
    const near = (e: Event) => { if (e.target instanceof Element && e.target.closest('[data-model]')) { sheet.load().catch(() => {}); off(); } };
    const off = () => { removeEventListener('pointerover', near, true); removeEventListener('touchstart', near, true); };
    addEventListener('pointerover', near, { capture: true, passive: true });
    addEventListener('touchstart', near, { capture: true, passive: true });
    return off;
  }, []);
  return { name, View: opened ? View : null, failed: failed && !View, forgive: useCallback(() => setFailed(false), []) };
}

function LoadFailed({ onGone }: { onGone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onGone, NOTICE_MS);
    addEventListener('pointerdown', onGone, { capture: true, passive: true });
    addEventListener('keydown', onGone, { capture: true, passive: true });
    return () => { clearTimeout(t); removeEventListener('pointerdown', onGone, { capture: true }); removeEventListener('keydown', onGone, { capture: true }); };
  }, [onGone]);
  return (
    <p role="status" className="fixed left-1/2 -translate-x-1/2 z-50 rounded bg-white px-s3 py-s2 text-body leading-5 whitespace-nowrap" style={{ top: 'calc(var(--top-h, 0px) + var(--spacing-s2))', color: TEXT, boxShadow: SHADOW }}>
      Model page did not load. Reload the page.
    </p>
  );
}

export default function ModelSheet({ stats, error }: { stats: StatsResponse | null; error: string | null }) {
  const { name, View, failed, forgive } = useModelSheet();
  if (View) return <View models={stats?.models ?? null} error={error} name={name} onClose={closeModel} />;
  return failed && <LoadFailed onGone={forgive} />;
}
