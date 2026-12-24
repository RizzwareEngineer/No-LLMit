import { expect, it, vi } from 'vitest';
import { late } from './late';

it('tries a second time by itself, and again when asked after both have failed', async () => {
  const fetchView = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('offline'));
  const part = late(fetchView), heard = vi.fn();
  part.subscribe(heard);
  await expect(part.load()).rejects.toThrow('offline');
  expect([fetchView.mock.calls.length, part.get(), heard.mock.calls.length]).toEqual([2, null, 0]);
  fetchView.mockResolvedValue('view');
  await part.load();
  await part.load();
  expect([fetchView.mock.calls.length, part.get(), heard.mock.calls.length]).toEqual([3, 'view', 1]);
});
