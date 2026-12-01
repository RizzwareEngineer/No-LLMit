import { expect, type Page } from '@playwright/test';

export async function batchIntersectionsUntilScrollEnd(page: Page, observed: string) {
  await page.addInitScript(selector => {
    const Native = window.IntersectionObserver;
    window.IntersectionObserver = class extends Native {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const held: IntersectionObserverEntry[] = [];
        let holding = false, watched = false;
        super(entries => {
          if (holding) held.push(...entries);
          else callback(entries, this);
        }, options);
        const observe = this.observe.bind(this);
        this.observe = (target: Element) => {
          if (!watched && target.matches(selector)) {
            watched = holding = true;
            addEventListener('scrollend', () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
              holding = false;
              if (held.length) callback(held.splice(0), this);
            }, 100))), { once: true });
          }
          observe(target);
        };
      }
    };
  }, observed);
}

export async function mountStatsRoom(page: Page) {
  await expect(async () => {
    await page.keyboard.press('Shift');
    await expect(page.locator('#race-panel')).toBeAttached({ timeout: 1_000 });
  }).toPass();
  await expect(page.locator('article[data-about]')).toBeAttached();
}
