import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { canChangeScreen, GROUNDBREAKING, pathsIn, tier } from './tier';

describe('the tier of a pull request', () => {
  it('is routine when the proof is identical and nothing deep changed, visible when the proof differs, and groundbreaking for a migration or a locked path whatever the proof says', () => {
    expect(tier(['web/src/lib/format.test.ts'], true)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['web/src/components/profiles/Profiles.tsx'], true)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['web/src/components/profiles/Profiles.tsx'], false)).toEqual({ name: 'visible', paths: [] });
    expect(tier(['web/src/app/page.tsx', 'supabase/migrations/20260101000000_hands.sql'], true)).toEqual({ name: 'groundbreaking', paths: ['supabase/migrations/20260101000000_hands.sql'] });
    expect(tier(['llm/registry.py'], true)).toEqual({ name: 'groundbreaking', paths: ['llm/registry.py'] });
  });

  it('is routine without a proof when no path can change a screen, and still groundbreaking by path', () => {
    expect(tier(['README.md', 'dataset/export.py'], false)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['README.md', 'dataset/export.py'], false)).toEqual(tier(['README.md', 'dataset/export.py'], true));
    expect(tier(['.github/workflows/ci.yml', 'README.md'], false)).toEqual({ name: 'groundbreaking', paths: ['.github/workflows/ci.yml'] });
    expect(tier(['web/src/app/page.tsx'], false)).toEqual({ name: 'visible', paths: [] });
    expect(tier(['web/src/app/page.tsx'], true)).toEqual({ name: 'routine', paths: [] });
  });
});

describe('whether changed paths can change a screen', () => {
  it('is true when a path under web, engine or llm is not Markdown, and false otherwise', () => {
    expect(canChangeScreen(['README.md'])).toBe(false);
    expect(canChangeScreen(['web/README.md'])).toBe(false);
    expect(canChangeScreen(['web/src/app/page.tsx'])).toBe(true);
    expect(canChangeScreen(['engine/api/table.go'])).toBe(true);
    expect(canChangeScreen(['llm/app.py'])).toBe(true);
    expect(canChangeScreen(['dataset/export.py', '.github/assets/table.png', 'design/system-design.excalidraw'])).toBe(false);
    expect(canChangeScreen(['README.md', 'web/src/lib/time.ts'])).toBe(true);
    expect(canChangeScreen([])).toBe(false);
  });
});

describe('the list of changed files as git diff -z writes it', () => {
  const names = ['web/src/end space ', 'web/src/a\ttab', 'web/src/a\nbreak', 'web/src/a"quote', 'web/src/a\\backslash', 'web/src/ümlaut', 'last'];
  const listOf = (paths: string[]) => paths.map(p => `${p}\0`).join('');

  it('gives back every name unchanged, the last one too, and no name for an empty text', () => {
    expect(pathsIn(listOf(names))).toEqual(names);
    expect(pathsIn('')).toEqual([]);
  });

  it('gives such a name the tier of its folder, and lets one in web/src change a screen', () => {
    for (const name of names.map(n => n.replace('web/src/', 'engine/game/')).slice(0, -1)) {
      expect(tier(pathsIn(listOf(['README.md', name])), true)).toEqual({ name: 'groundbreaking', paths: [name] });
    }
    for (const name of names.slice(0, -1)) expect(canChangeScreen(pathsIn(listOf(['README.md', name])))).toBe(true);
  });

  it('gets no command line into the log of the tier job from such a name', () => {
    const folder = mkdtempSync(join(tmpdir(), 'tier-'));
    try {
      const list = join(folder, 'changed.txt');
      writeFileSync(list, listOf(['engine/game/a\n::error::x']));
      const script = fileURLToPath(new URL('../../tests/proof/tier-check.ts', import.meta.url));
      const log = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, list], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } });
      expect(log.split('\n').filter(line => line.startsWith('::'))).toEqual([expect.stringMatching(/^::notice title=tier::/)]);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe('the groundbreaking lists', () => {
  const tiersOf = (paths: string[]) => Object.fromEntries(paths.map(p => [p, tier([p], true).name]));
  const all = (paths: string[], name: string) => Object.fromEntries(paths.map(p => [p, name]));

  it('hold the files that change saved data or decide what gets checked, deleted ones too', () => {
    const paths = [
      'dataset/schema.py', 'dataset/rows.py', 'engine/api/record.go', 'llm/decide.py',
      'web/src/lib/tier.ts', 'web/tests/proof/run.ts', 'web/tests/proof/compare.ts', 'scripts/no-new-comments.mjs', 'scripts/gate.sh', 'scripts/removed.sh',
      'web/eslint.config.mjs', 'web/playwright.config.ts', 'web/vitest.config.ts', 'web/tsconfig.json', 'ruff.toml', 'pyrightconfig.json', 'llm/pytest.ini',
      'engine/api/save.go', 'engine/api/config.go', 'engine/main.go', 'engine/store/store.go', 'engine/store/supabase.go', 'llm/tests/conftest.py', 'dataset/tests/conftest.py',
      'engine/game/pot.go', 'engine/history/history.go', 'engine/go.mod', 'engine/go.sum', 'railway.json', 'web/package.json', 'web/package-lock.json', 'dataset/pytest.ini',
    ];
    expect(tiersOf(paths)).toEqual(all(paths, 'groundbreaking'));
  });

  it('leave ordinary files alone', () => {
    const paths = [
      'web/src/components/profiles/Profiles.tsx', 'web/src/lib/tier.test.ts', 'engine/api/record_test.go', 'llm/tests/test_parsing.py', 'web/tests/stats.spec.ts', 'web/tests/fixture/servers.ts',
      'dataset/export.py', 'dataset/hh.py', '.github/assets/table.png', 'web/README.md', 'web/next.config.ts', 'web/postcss.config.mjs',
    ];
    expect(tiersOf(paths)).toEqual(all(paths, 'routine'));
  });

  it('name nothing that git no longer tracks', () => {
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: new URL('../../..', import.meta.url), encoding: 'utf8' }).split('\0');
    const { folders, files, patterns } = GROUNDBREAKING;
    expect([
      ...folders.filter(f => !tracked.some(p => p.startsWith(f))),
      ...files.filter(f => !tracked.includes(f)),
      ...patterns.filter(r => !tracked.some(p => r.test(p))).map(String),
    ]).toEqual([]);
  });
});
