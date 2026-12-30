import { test, expect } from '@playwright/test';

test('owner reorders and hides homepage sections, then resets', async ({ page, context }) => {
  await page.goto('/backdoor');
  await page.getByLabel('Email').fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const card = page.locator('form', { has: page.getByRole('heading', { name: 'Homepage layout' }) });
  const ids = () => visitor.locator('main section.act[id]').evaluateAll((els) => els.map((e) => e.id));
  const visitor = await context.newPage();

  await card.getByLabel('Layout preset').selectOption('Focused');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByText('Saved. It is live now.')).toBeVisible();
  await visitor.goto('/');
  expect(await ids()).toEqual(['flagship', 'contact']);

  await card.getByRole('button', { name: 'Reset to default' }).click();
  await card.getByRole('button', { name: 'Move Contact invitation up' }).click();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => { await visitor.reload(); return ids(); }).toEqual(['flagship', 'capabilities', 'contact', 'lab']);

  for (const box of await card.getByRole('checkbox').all()) await box.uncheck();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByText(/at least one section/i)).toBeVisible();

  await card.getByRole('button', { name: 'Reset to default' }).click();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => { await visitor.reload(); return ids(); }).toEqual(['flagship', 'capabilities', 'lab', 'contact']);
});
