import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const OWNER = { email: 'owner@hamxell.test', password: 'correct horse battery staple' };
const problems = [];
test.beforeEach(({ page }) => {
  problems.length = 0;
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
});
test.afterEach(() => expect(problems).toEqual([]));

async function signIn(page) {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill(OWNER.email); await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

// Real touch input on touch devices, mouse elsewhere.
async function drag(page, isMobile, from, dx, dy) {
  const steps = 8;
  if (!isMobile) {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps }); await page.mouse.up(); return;
  }
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', from.x, from.y);
  for (let i = 1; i <= steps; i++) await touch('touchMove', from.x + (dx * i) / steps, from.y + (dy * i) / steps);
  await touch('touchEnd'); await cdp.detach();
}

test('keyword and description search work from the projects page @mobile', async ({ page, isMobile }) => {
  const tag = isMobile ? 'mobileword' : 'deskword';
  await signIn(page);
  await page.getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill(`Finder ${tag}`); await page.getByLabel('Slug').fill(`finder-${tag}`);
  await page.getByLabel('Summary (required to publish)').fill('A project to find.');
  await page.getByLabel(/^Search keywords/).fill(`${tag}-kw`);
  await page.getByLabel('Description (blank line = new paragraph)').fill(`Only described by ${tag}-desc.`);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: `Edit Finder ${tag}` })).toBeVisible();
  await page.getByLabel('Visibility').selectOption('PUBLISHED');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/^Saved \(version/)).toBeVisible();

  const form = page.getByRole('search', { name: 'Filter projects' });
  const result = page.getByRole('heading', { name: `Finder ${tag}` });
  await page.goto('/projects');
  await form.getByLabel('Keyword').fill(`${tag}-kw`); await form.getByRole('button', { name: 'Apply' }).click();
  await expect(result).toBeVisible();
  await page.getByRole('link', { name: `Remove filter Keyword: ${tag}-kw` }).click();
  await form.getByLabel('Search').fill(`${tag}-desc`); await form.getByRole('button', { name: 'Apply' }).click();
  await expect(result).toBeVisible();
  await form.getByLabel('Keyword').fill(`${tag}-desc`); await form.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('No projects match.')).toBeVisible();
});

for (const [name, opener, id] of [['starred', '#open-stars', '#stars-drawer'], ['notifications', '#open-notices', '#notices-drawer'], ['inquiry', '#open-inquiry', '#inquiry-drawer']]) {
  test(`${name} drawer: short drag stays, past 30% closes, Escape still works @mobile`, async ({ page, isMobile }) => {
    await page.goto(name === 'inquiry' ? '/contact' : '/');
    await page.waitForLoadState('networkidle');
    const drawer = page.locator(id);
    await expect(drawer).toBeHidden();
    await page.locator(opener).first().click();
    await expect(drawer).toBeVisible();
    if (name === 'starred') {
      expect((await drawer.boundingBox()).height).toBeLessThan((await page.evaluate(() => innerHeight)) * 0.8);
      await expect(page.locator('#stars-clear')).toBeHidden();
    }
    const box = await drawer.boundingBox();
    const from = { x: box.x + 8, y: box.y + box.height * 0.6 };
    await drag(page, isMobile, from, box.width * 0.2, 0);
    await page.waitForTimeout(300);
    await expect(drawer).toBeVisible();
    expect((await drawer.boundingBox()).x).toBeCloseTo(box.x, 0);
    await drag(page, isMobile, from, 0, -120); // vertical movement is scrolling, not dismissal
    await expect(drawer).toBeVisible();
    await drag(page, isMobile, from, box.width * 0.5, 0);
    await expect(drawer).toBeHidden();
    await page.locator(opener).first().click();
    expect((await drawer.boundingBox()).x).toBeCloseTo(box.x, 0);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.locator(opener).first()).toBeFocused();
  });
}

test('starred drawer grows, scrolls and clears its saved projects @mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('hxc_starred_v1', JSON.stringify(Array.from({ length: 16 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: `Saved project ${index + 1}`,
    slug: `saved-project-${index + 1}`,
  })))));
  await page.reload();
  await page.locator('#open-stars').click();
  await expect(page.locator('#stars-list li')).toHaveCount(16);
  expect((await page.locator('#stars-drawer').boundingBox()).height).toBeLessThan(844 * 0.8);
  await expect(page.locator('#stars-clear')).toBeVisible();
  expect(await page.locator('#stars-list').evaluate((list) => list.scrollHeight > list.clientHeight)).toBe(true);
  await page.locator('#stars-clear').click();
  await expect(page.locator('#stars-list')).toBeEmpty();
  await expect(page.locator('#stars-empty')).toBeVisible();
  await expect(page.locator('#star-count')).toBeHidden();
});

test('mobile menu drags up to close and keeps focus on its button @mobile', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 820, height: 1000 }); // tablet width uses the overlay menu
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const toggle = page.getByRole('button', { name: 'Menu' });
  await toggle.click();
  const { height, width } = page.viewportSize();
  const from = { x: width - 30, y: height * 0.7 };
  await drag(page, isMobile, from, 0, -height * 0.15);
  await page.waitForTimeout(300);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await drag(page, isMobile, from, 0, -height * 0.45);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
});

test('dashboard shows the new figures without overflow, and an error without figures @mobile', async ({ page }) => {
  await signIn(page);
  for (const id of ['total', 'restricted', 'indevelopment', 'releases', 'announcements']) await expect(page.locator(`.card[data-id="${id}"] b`)).toHaveText(/^\d+$/);
  for (const name of ['Recent releases', 'Active announcements', 'Recent notifications']) await expect(page.getByRole('region', { name })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect((await new AxeBuilder({ page }).include('#app').withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.route('**/api/admin/dashboard', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"INTERNAL","message":"x"}}' }));
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('Dashboard figures could not be loaded.');
  await expect(page.locator('.card')).toHaveCount(0);
});
