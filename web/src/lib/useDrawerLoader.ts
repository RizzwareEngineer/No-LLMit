import { useEffect, useState } from "react";
import { loadDrawer, onDrawerLoaded } from "@/lib/drawer";
import { closeModel } from "@/lib/modelView";

export function useDrawerLoader(drawerSlug: string | null) {
  const [drawerEver, setDrawerEver] = useState(false);
  const [drawerFailed, setDrawerFailed] = useState(false);
  useEffect(() => {
    if (!drawerSlug || drawerEver) return;
    let live = true;
    loadDrawer().then(() => { if (live) { setDrawerFailed(false); setDrawerEver(true); } }, () => { if (live) { setDrawerFailed(true); closeModel(); } });
    return () => { live = false; };
  }, [drawerSlug, drawerEver]);
  useEffect(() => onDrawerLoaded(() => setDrawerFailed(false)), []);
  useEffect(() => {
    if (!drawerFailed) return;
    const clear = () => setDrawerFailed(false);
    const t = setTimeout(clear, 6000);
    addEventListener('pointerdown', clear, { capture: true, passive: true });
    addEventListener('keydown', clear, { capture: true, passive: true });
    return () => { clearTimeout(t); removeEventListener('pointerdown', clear, { capture: true }); removeEventListener('keydown', clear, { capture: true }); };
  }, [drawerFailed]);
  useEffect(() => {
    const near = (e: Event) => { if (e.target instanceof Element && e.target.closest('[data-model]')) { loadDrawer().catch(() => {}); off(); } };
    const off = () => { removeEventListener('pointerover', near, true); removeEventListener('touchstart', near, true); };
    addEventListener('pointerover', near, { capture: true, passive: true });
    addEventListener('touchstart', near, { capture: true, passive: true });
    return off;
  }, []);
  return { drawerEver, drawerFailed };
}
