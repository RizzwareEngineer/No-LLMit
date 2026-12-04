import { describe, expect, it } from 'vitest';
import { tier } from './tier';

describe('the tier of a pull request', () => {
  it('is routine when the proof is identical and nothing deep changed, visible when the proof differs, and groundbreaking for a migration or a locked path whatever the proof says', () => {
    expect(tier(['web/src/lib/format.test.ts'], true)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['web/src/components/StatsTable.tsx'], true)).toEqual({ name: 'routine', paths: [] });
    expect(tier(['web/src/components/StatsTable.tsx'], false)).toEqual({ name: 'visible', paths: [] });
    expect(tier(['web/src/app/page.tsx', 'supabase/migrations/20260101000000_hands.sql'], true)).toEqual({ name: 'groundbreaking', paths: ['supabase/migrations/20260101000000_hands.sql'] });
    expect(tier(['llm/registry.py'], true)).toEqual({ name: 'groundbreaking', paths: ['llm/registry.py'] });
  });
});
