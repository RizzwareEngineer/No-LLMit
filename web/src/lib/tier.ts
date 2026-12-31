import locked from '../../../.github/locked-values.json' with { type: 'json' };

export type Tier = 'groundbreaking' | 'visible' | 'routine';

export const GROUNDBREAKING = {
  folders: ['supabase/migrations/', 'engine/game/', 'engine/history/', 'engine/store/', '.github/workflows/', 'checks/', 'scripts/', 'web/tests/proof/'],
  files: [
    ...locked.settings, '.github/locked-values.json',
    'dataset/schema.py', 'dataset/rows.py', 'engine/api/record.go', 'engine/api/save.go', 'engine/api/config.go', 'engine/main.go', 'llm/decide.py', 'web/src/lib/tier.ts',
    'web/eslint.config.mjs', 'web/playwright.config.ts', 'web/vitest.config.ts', 'web/tsconfig.json',
    'ruff.toml', 'pyrightconfig.json', 'llm/pytest.ini', 'dataset/pytest.ini', 'llm/tests/conftest.py', 'dataset/tests/conftest.py',
    'railway.json', 'Makefile', 'web/package.json', 'web/package-lock.json', 'engine/go.mod', 'engine/go.sum',
  ],
  patterns: [/(^|\/)([^/]*\.)?Dockerfile(\.[^/]*)?$/, /^(llm|dataset)\/requirements[^/]*\.txt$/],
};
const SCREEN_FOLDERS = ['web/', 'engine/', 'llm/'];

const groundbreaking = (p: string) => GROUNDBREAKING.folders.some(f => p.startsWith(f)) || GROUNDBREAKING.files.includes(p) || GROUNDBREAKING.patterns.some(r => r.test(p));

export const pathsIn = (gitList: string) => gitList.split('\0').filter(Boolean);

export const canChangeScreen = (changedPaths: readonly string[]) => changedPaths.some(p => SCREEN_FOLDERS.some(f => p.startsWith(f)) && !p.endsWith('.md'));

export function tier(changedPaths: readonly string[], proofIdentical: boolean): { name: Tier; paths: string[] } {
  const paths = changedPaths.filter(groundbreaking);
  return { name: paths.length ? 'groundbreaking' : proofIdentical || !canChangeScreen(changedPaths) ? 'routine' : 'visible', paths };
}
