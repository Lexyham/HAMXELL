import { test, expect } from '@playwright/test';

async function signIn(page) {
  await page.goto('/backdoor/');
  await page.getByLabel('Email').fill('owner@hamxell.test');
  await page.getByLabel('Password', { exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
const nav = (page, name) => page.getByRole('button', { name, exact: true }).first().click();

test('autosave keeps drafts for projects, journal and pages, and restores them after a reload', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept()); // the existing leave-page warning
  await signIn(page);
  const cases = [
    { open: async () => { await nav(page, 'Projects'); await page.getByRole('button', { name: 'New project' }).click(); }, field: () => page.getByLabel('Name', { exact: true }) },
    { open: async () => { await nav(page, 'Content'); await page.getByRole('button', { name: 'New', exact: true }).click(); }, field: () => page.getByLabel('Title', { exact: true }) },
    { open: async () => { await nav(page, 'Content'); await page.getByRole('tab', { name: 'Pages' }).click(); }, field: () => page.getByLabel('Body (blank line = new paragraph)').first() },
  ];
  for (const c of cases) {
    await c.open();
    await c.field().fill('Draft that survives');
    await expect(page.getByText('Autosave: Unsaved')).toBeVisible();
    await expect(page.getByText('Autosave: Saved')).toBeVisible();
    await expect(page.getByText('Unsaved changes').first()).toBeVisible(); // still not published
    await page.reload(); await c.open();
    await page.getByRole('button', { name: 'Restore draft' }).click();
    await expect(c.field()).toHaveValue('Draft that survives');
    await expect(page.getByText('Autosave: Saved')).toBeVisible();
    await page.reload();
  }
  // Saving without answering the banner keeps the older draft.
  await cases[2].open();
  const save = () => page.locator('form.panel').first().getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore draft' })).toBeVisible();
  await save();
  await expect(page.getByText(/Saved \(revision \d+\)/)).toBeVisible();
  await page.reload(); await cases[2].open();
  // A real save of the restored content applies it and removes the draft.
  await page.getByRole('button', { name: 'Restore draft' }).click();
  await save();
  await expect(page.getByText(/Saved \(revision \d+\)/)).toBeVisible();
  await page.reload(); await cases[2].open();
  await expect(cases[2].field()).toHaveValue('Draft that survives');
  await expect(page.getByRole('button', { name: 'Restore draft' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
