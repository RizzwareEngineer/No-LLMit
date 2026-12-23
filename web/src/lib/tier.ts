import locked from '../../../.github/locked-values.json' with { type: 'json' };

export type Tier = 'groundbreaking' | 'visible' | 'routine';

export const GROUNDBREAKING = {
  folders: ['supabase/migrations/', 'engine/game/', 'engine/history/', '.github/workflows/', 'scripts/', 'web/tests/proof/'],
  files: [
    ...locked.locked.map(l => l.path),
    'dataset/schema.py', 'dataset/rows.py', 'engine/api/record.go', 'llm/decide.py', 'web/src/lib/tier.ts',
    'railway.json', 'Makefile', 'web/package.json', 'web/package-lock.json', 'engine/go.mod', 'engine/go.sum',
  ],
  patterns: [
    /(^|\/)([^/]*\.)?Dockerfile(\.[^/]*)?$/, /^(llm|dataset)\/requirements[^/]*\.txt$/,
    /(^|\/)eslint\.config\.[cm]?[jt]s$/, /(^|\/)playwright\.config\.[cm]?[jt]s$/, /(^|\/)vitest\.config\.[cm]?[jt]s$/,
    /(^|\/)ruff\.toml$/, /(^|\/)pyrightconfig\.json$/, /(^|\/)staticcheck\.conf$/, /(^|\/)pytest\.ini$/, /(^|\/)tsconfig\.json$/,
  ],
};
const SCREEN_FOLDERS = ['web/', 'engine/', 'llm/'];

const groundbreaking = (p: string) => GROUNDBREAKING.folders.some(f => p.startsWith(f)) || GROUNDBREAKING.files.includes(p) || GROUNDBREAKING.patterns.some(r => r.test(p));

export const canChangeScreen = (changedPaths: readonly string[]) => changedPaths.some(p => SCREEN_FOLDERS.some(f => p.startsWith(f)) && !p.endsWith('.md'));

export function tier(changedPaths: readonly string[], proofIdentical: boolean): { name: Tier; paths: string[] } {
  const paths = changedPaths.filter(groundbreaking);
  return { name: paths.length ? 'groundbreaking' : proofIdentical || !canChangeScreen(changedPaths) ? 'routine' : 'visible', paths };
}
