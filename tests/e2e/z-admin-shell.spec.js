import { test, expect } from '@playwright/test';

const STATES = ['default', 'hover', 'focus-visible', 'active', 'disabled', 'loading', 'error', 'success', 'selected'];

test('every control has nine visibly distinct states @mobile', async ({ page }) => {
  await page.goto('/backdoor/states.html');
  await expect(page.locator('[data-cell]')).toHaveCount(63);
  await page.mouse.move(0, 0);
  const looks = await page.locator('[data-cell]').evaluateAll((cells) => cells.map((td) => {
    const s = getComputedStyle(td.firstElementChild);
    return [td.dataset.cell.split(':')[0], [s.borderColor, s.borderStyle, s.outlineStyle, s.filter, s.transform, s.opacity, s.boxShadow].join('|')];
  }));
  for (const name of new Set(looks.map(([n]) => n))) expect(new Set(looks.filter(([n]) => n === name).map(([, l]) => l)).size, name).toBe(STATES.length);
});
