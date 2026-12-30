import { test, expect } from '@playwright/test';

const problems = [];
const watch = (page) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
};
test.afterAll(() => expect(problems, 'no CSP violations or page errors').toEqual([]));

async function adminLogin(page) {
  await page.goto('/backdoor');
  const email = page.getByLabel('Email'); const dash = page.getByRole('heading', { name: 'Dashboard' });
  await email.or(dash).first().waitFor();
  if (await email.isVisible()) { await email.fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple'); await page.getByRole('button', { name: 'Sign in' }).click(); }
  await expect(dash).toBeVisible();
}
const nav = (page, name) => page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true }).click();

async function newProject(page, { name, slug, tech }) {
  await nav(page, 'Projects');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Name').fill(name); await page.getByLabel('Slug').fill(slug);
  await page.getByLabel('Summary (required to publish)').fill('Taxonomy test project.');
  if (tech) await page.getByLabel('Technologies (comma separated)').fill(tech);
}

test('owner manages technologies: suggestions, rename everywhere, merge, and delete', async ({ page }) => {
  watch(page); await adminLogin(page);
  await newProject(page, { name: 'Taxo One', slug: 'taxo-one', tech: 'rustlang, zigzag' });
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Taxo One' })).toBeVisible();

  await newProject(page, { name: 'Taxo Two', slug: 'taxo-two' });
  const chip = page.getByRole('button', { name: '+ rustlang' });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page.getByLabel('Technologies (comma separated)')).toHaveValue('rustlang');
  await expect(chip).toHaveCount(0);
  await page.getByLabel('Technologies (comma separated)').fill('RUSTLANG, zigzag');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Taxo Two' })).toBeVisible();
  await expect(page.getByLabel('Technologies (comma separated)')).toHaveValue('rustlang, zigzag');

  await nav(page, 'Content');
  await page.getByRole('tab', { name: 'Taxonomy' }).click();
  await page.getByRole('tab', { name: 'Technologies' }).click();
  const rust = page.locator('.taxonomy-row', { has: page.getByLabel('Name of rustlang') });
  await expect(rust.getByText('2 projects')).toBeVisible();
  await rust.getByLabel('Name of rustlang').fill('Rust');
  await rust.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Name of Rust')).toBeVisible();

  const zig = page.locator('.taxonomy-row', { has: page.getByLabel('Name of zigzag') });
  await zig.getByLabel('Merge zigzag into').selectOption({ label: 'Rust' });
  await zig.getByRole('button', { name: 'Merge' }).click();
  await page.getByRole('button', { name: 'Merge without sliding' }).click();
  await expect(page.getByLabel('Name of zigzag')).toHaveCount(0);
  await expect(page.locator('.taxonomy-row', { has: page.getByLabel('Name of Rust') }).getByText('2 projects')).toBeVisible();

  await nav(page, 'Projects');
  await page.getByRole('row', { name: /Taxo Two/ }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Technologies (comma separated)')).toHaveValue('Rust');

  await nav(page, 'Content');
  await page.getByRole('tab', { name: 'Taxonomy' }).click();
  await page.getByRole('tab', { name: 'Technologies' }).click();
  await page.locator('.taxonomy-row', { has: page.getByLabel('Name of Rust') }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete without sliding' }).click();
  await expect(page.getByLabel('Name of Rust')).toHaveCount(0);
});
