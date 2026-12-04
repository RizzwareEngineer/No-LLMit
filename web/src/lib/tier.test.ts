import { describe, expect, it } from 'vitest';
import { canChangeScreen, tier } from './tier';

describe('the tier of a pull request', () => {
  it('is routine when the proof is identical and nothing deep changed, visible when the proof differs, and groundbreaking for a migration or a locked path whatever the proof says', () => {
    expect(tier(['web/src/lib/format.test.ts'], true)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['web/src/components/StatsTable.tsx'], true)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['web/src/components/StatsTable.tsx'], false)).toEqual({ name: 'visible', paths: [] });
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
