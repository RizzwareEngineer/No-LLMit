import locked from '../../../.github/locked-values.json' with { type: 'json' };

export type Tier = 'groundbreaking' | 'visible' | 'routine';

const FOLDERS = ['supabase/migrations/', 'engine/game/', 'engine/history/', '.github/workflows/'];
const FILES = [
  ...locked.locked.map(l => l.path),
  'railway.json', 'scripts/gate.sh', 'Makefile',
  'web/package.json', 'web/package-lock.json', 'engine/go.mod', 'engine/go.sum',
];
const PATTERNS = [/(^|\/)([^/]*\.)?Dockerfile(\.[^/]*)?$/, /^(llm|dataset)\/requirements[^/]*\.txt$/];
const SCREEN_FOLDERS = ['web/', 'engine/', 'llm/'];

const groundbreaking = (p: string) => FOLDERS.some(f => p.startsWith(f)) || FILES.includes(p) || PATTERNS.some(r => r.test(p));

export const canChangeScreen = (changedPaths: readonly string[]) => changedPaths.some(p => SCREEN_FOLDERS.some(f => p.startsWith(f)) && !p.endsWith('.md'));

export function tier(changedPaths: readonly string[], proofIdentical: boolean): { name: Tier; paths: string[] } {
  const paths = changedPaths.filter(groundbreaking);
  return { name: paths.length ? 'groundbreaking' : proofIdentical || !canChangeScreen(changedPaths) ? 'routine' : 'visible', paths };
}
