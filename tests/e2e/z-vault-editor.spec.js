import { test, expect } from '@playwright/test';

// Regression cover for the Vault note editor: task boxes, code highlighting and HTML injection.
const PIN = '482915';
const problems = [];
test.beforeEach(({ page }) => {
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
});
test.afterAll(() => expect(problems).toEqual([]));

async function openVault(page) {
  await page.goto('/backdoor');
  const email = page.getByLabel('Email'); const vault = page.getByRole('button', { name: 'Vault', exact: true });
  await expect(email.or(vault)).toBeVisible();
  if (await email.isVisible()) { await email.fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple'); await page.getByRole('button', { name: 'Sign in' }).click(); }
  await vault.click();
  const setup = page.getByRole('button', { name: 'Create PIN' }); const unlock = page.getByRole('button', { name: 'Unlock' });
  await expect(setup.or(unlock)).toBeVisible();
  if (await setup.isVisible()) { await page.getByLabel('Account password').fill('correct horse battery staple'); await page.getByLabel('New Vault PIN').fill(PIN); await setup.click(); }
  else { await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await unlock.click(); }
  await expect(page.getByRole('button', { name: 'New note' })).toBeVisible();
}
async function newNote(page, title) {
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Title').fill(title);
  await showFormatting(page);
  return page.getByRole('textbox', { name: 'Rich text note editor' });
}
const showFormatting = async (page) => { const b = page.getByRole('button', { name: 'Formatting', exact: true }); if (await b.getAttribute('aria-expanded') !== 'true') await b.click(); };
const save = async (page) => { await page.getByRole('button', { name: 'Save note' }).click(); await expect(page.getByText('Saved.')).toBeVisible(); };
const reopen = async (page, title) => {
  await page.getByRole('button', { name: /Lock now/ }).click(); await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
  await openVault(page); await page.locator('.list .item', { hasText: title }).click();
  await showFormatting(page);
  return page.getByRole('textbox', { name: 'Rich text note editor' });
};

test('a task box can be ticked and unticked, and the state survives saving and reopening', async ({ page }) => {
  await openVault(page);
  let editor = await newNote(page, 'Task regression');
  await editor.click(); await page.getByRole('button', { name: 'Task', exact: false }).click();
  const box = () => editor.locator('input[type=checkbox]');
  await expect(box()).not.toBeChecked();
  await box().click(); await expect(box()).toBeChecked();
  await save(page);
  editor = await reopen(page, 'Task regression'); await expect(box()).toBeChecked();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('.note-preview input[type=checkbox]')).toBeChecked();
  await expect(page.locator('.note-preview input[type=checkbox]')).toBeDisabled();
  await box().click(); await expect(box()).not.toBeChecked();
  await save(page);
  editor = await reopen(page, 'Task regression'); await expect(box()).not.toBeChecked();
});

test('code blocks and code attachments are highlighted without changing the text', async ({ page }) => {
  await openVault(page);
  const editor = await newNote(page, 'Code regression');
  const line = 'const answer = "<b>42</b>"; // note';
  await editor.fill(line); await editor.press('Control+A');
  await page.getByLabel('Text style').selectOption('PRE');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const view = page.locator('.note-preview');
  await expect(view.locator('.tok-kw')).toHaveText('const');
  await expect(view.locator('.tok-str')).toHaveText('"<b>42</b>"');
  await expect(view.locator('.tok-com')).toHaveText('// note');
  await expect(view.locator('pre')).toHaveText(line);
  await expect(view.locator('b')).toHaveCount(0);
  await save(page);
  await page.getByRole('button', { name: 'Attach files' }).click();
  await page.getByLabel('Add files or import audio').setInputFiles({ name: 'snippet.js', mimeType: 'text/javascript', buffer: Buffer.from('return 7; // <img src=x onerror=alert(1)>') });
  await page.locator('.vault-file-row', { hasText: 'snippet.js' }).getByRole('button', { name: 'Preview' }).click();
  await page.getByLabel('Vault PIN', { exact: true }).fill(PIN); await page.getByRole('button', { name: 'Authorize' }).click();
  const output = page.locator('.vault-file-output');
  await expect(output.locator('.tok-kw')).toHaveText('return');
  await expect(output.locator('.tok-num')).toHaveText('7');
  await expect(output.locator('img')).toHaveCount(0);
});

test('the editor sanitiser strips hostile markup and keeps safe formatting', async ({ page }) => {
  await page.goto('/backdoor');
  const out = await page.evaluate(async () => {
    const { sanitizeRichHtml, setEditorValue, getEditorValue, highlight } = await import('/backdoor/vault-editor.js');
    const hostile = '<p onclick="x()" style="color:red"><strong>ok</strong></p><script>window.__xss=1</scr' + 'ipt>'
      + '<img src=x onerror="window.__xss=2"><iframe src="/"></iframe><svg><a href="javascript:x">s</a></svg>'
      + '<a href="javascript:window.__xss=3">bad</a><a href="data:text/html,x">data</a><a href="https://example.com/">good</a>'
      + '<input type="text" value="x"><input type="checkbox" checked onchange="window.__xss=4"><!-- c -->';
    const clean = sanitizeRichHtml(hostile);
    const host = document.createElement('div'); document.body.append(host);
    setEditorValue(host, '- [x] done <img src=x onerror=alert(1)>\n```js\n<script>window.__xss=5</scr' + 'ipt>\n```');
    const legacy = host.innerHTML; const stored = getEditorValue(host);
    host.replaceChildren(highlight('"<img src=x onerror=window.__xss=6>"'));
    return { clean, legacy, stored, images: host.querySelectorAll('img,script').length, xss: window.__xss };
  });
  expect(out.clean).not.toMatch(/<script|<img|<iframe|<svg|onclick|onerror|onchange|style=|javascript:|data:|type="text"|<!--/i);
  expect(out.clean).toContain('<strong>ok</strong>');
  expect(out.clean).toContain('href="https://example.com/"');
  expect(out.clean).toContain('type="checkbox" checked=""');
  expect(out.legacy).not.toMatch(/<img|<script/i);
  expect(out.legacy).toContain('<pre><code>&lt;script&gt;');
  expect(out.stored).toContain('type="checkbox" checked=""');
  expect(out.images).toBe(0);
  expect(out.xss).toBeUndefined();
});
