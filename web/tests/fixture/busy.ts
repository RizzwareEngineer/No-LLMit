import { expect, type Page } from '@playwright/test';

export async function batchIntersectionsUntilScrollEnd(page: Page) {
  await page.addInitScript(() => {
    const Native = window.IntersectionObserver;
    const flushes = new Set<() => void>();
    addEventListener('scrollend', () => requestAnimationFrame(() => flushes.forEach(f => f())));
    window.IntersectionObserver = class extends Native {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const held: IntersectionObserverEntry[] = [];
        super(entries => { held.push(...entries); }, options);
        flushes.add(() => { if (held.length) callback(held.splice(0), this); });
      }
    };
  });
}

export async function mountStatsRoom(page: Page) {
  await expect(async () => {
    await page.keyboard.press('Shift');
    await expect(page.locator('#race-panel')).toBeAttached({ timeout: 1_000 });
  }).toPass();
  await expect(page.locator('article[data-about]')).toBeAttached();
}
