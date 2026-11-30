type Drawer = typeof import('@/components/ModelDrawer');
let chunk: Promise<Drawer> | null = null;
export let ModelDrawer: Drawer['default'] | null = null;
const loaded = new Set<() => void>();
export const loadDrawer = () => chunk ??= import('@/components/ModelDrawer').catch(() => import('@/components/ModelDrawer'))
  .then(m => { ModelDrawer = m.default; loaded.forEach(f => f()); return m; }, e => { chunk = null; throw e; });
export const onDrawerLoaded = (f: () => void) => { loaded.add(f); return () => { loaded.delete(f); }; };
