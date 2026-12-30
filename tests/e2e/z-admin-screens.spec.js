import { test, expect } from '@playwright/test';
import { buildZip } from '../zip.js';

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
  if (await email.isVisible()) {
    await email.fill('owner@hamxell.test'); await page.getByLabel('Password').fill('correct horse battery staple'); await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(dash).toBeVisible();
}
const tab = (page, name) => page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true }).click();

test.describe.configure({ mode: 'serial' });

test('command palette hides suggestions until a query is entered', async ({ page }) => {
  watch(page); await adminLogin(page);
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: 'Type a command' }); const list = page.locator('#cmd-list'); const empty = page.locator('.palette [role="status"]');
  await expect(list).toBeHidden(); await expect(list).toBeEmpty(); await expect(input).toHaveAttribute('aria-expanded', 'false'); await expect(empty).toHaveText('');
  await input.fill('go to pro');
  await expect(list).toBeVisible(); await expect(list.getByRole('option', { name: 'Go to Projects' })).toBeVisible(); await expect(list.getByRole('option')).toHaveCount(1);
  await input.fill('no-such-command');
  await expect(list).toBeHidden(); await expect(empty).toHaveText('No matching command.'); await expect(input).toHaveAttribute('aria-expanded', 'false');
  await input.fill('');
  await expect(list).toBeHidden(); await expect(empty).toHaveText('');
});

test('dashboard cards reorder by keyboard without visible arrow buttons', async ({ page }) => {
  watch(page); await adminLogin(page);
  const cards = page.locator('.cards > .card'); const firstId = await cards.first().getAttribute('data-id'); const secondId = await cards.nth(1).getAttribute('data-id');
  const handle = page.locator(`.cards > [data-id="${firstId}"] .widget-grip`);
  await expect(page.locator('.widget-move')).toHaveCount(0);
  await expect(handle).toHaveAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
  await handle.focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('.cards > .card').first()).toHaveAttribute('data-id', secondId);
  await expect(page.locator(`.cards > [data-id="${firstId}"] .widget-grip`)).toBeFocused();
});

test('owner writes and publishes a journal post, edits About, and manages capabilities from the admin UI', async ({ page }) => {
  watch(page); await adminLogin(page); await tab(page, 'Content');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Title').fill('Shipping the admin'); await page.getByLabel('Slug').fill('shipping-the-admin');
  await page.getByLabel('Body').fill('We shipped it.\n\n```js\nlet ok = true;\n```'); await page.getByLabel('Visibility', { exact: true }).selectOption('PUBLISHED');
  await page.getByRole('button', { name: 'Create' }).click(); await expect(page.getByText('Saved.')).toBeVisible();
  await page.goto('/journal/shipping-the-admin'); await expect(page.getByRole('heading', { level: 1, name: 'Shipping the admin' })).toBeVisible(); await expect(page.locator('.code-block code')).toHaveText('let ok = true;');

  await adminLogin(page); await tab(page, 'Content'); await page.getByRole('tab', { name: 'Pages' }).click();
  const about = page.locator('form', { hasText: 'About page' }); await about.getByLabel('Body (blank line = new paragraph)').fill('Written in the admin.'); await about.getByRole('button', { name: 'Save', exact: true }).click(); await expect(about.getByText(/Saved \(revision/)).toBeVisible();
  await page.goto('/about'); await expect(page.getByText('Written in the admin.')).toBeVisible();

  await adminLogin(page); await tab(page, 'Content'); await page.getByRole('tab', { name: 'Capabilities' }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click(); await page.getByLabel('Name').fill('Developer Tooling'); await page.getByLabel('Slug').fill('dev-tooling'); await page.getByLabel('Summary').fill('Tools that help builders.');
  await page.getByRole('button', { name: 'Create' }).click(); await expect(page.getByText('Saved.')).toBeVisible();
  await page.goto('/capabilities'); await expect(page.getByRole('heading', { name: 'Developer Tooling' })).toBeVisible();
});

test('owner runs an announcement and a notification from the UI', async ({ page, request }) => {
  watch(page); await adminLogin(page); await tab(page, 'Announcements');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Caption').fill('Read the journal'); await page.getByLabel('Or link (site path or https URL)').fill('/journal'); await page.getByLabel('Active').check();
  await page.getByRole('button', { name: 'Create' }).click(); await expect(page.getByText('Saved.')).toBeVisible();
  expect((await (await request.get('/api/v1/announcements')).json()).data.map((a) => a.caption)).toContain('Read the journal');
  await page.getByRole('tab', { name: 'Official notifications' }).click(); await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Title').fill('Scheduled maintenance Friday'); await page.getByLabel('Severity').selectOption('WARNING'); await page.getByLabel('Display').selectOption('BANNER'); await page.getByLabel('Active').check();
  await page.getByRole('button', { name: 'Create' }).click(); await expect(page.getByText('Saved.')).toBeVisible();
  await page.goto('/projects'); await expect(page.locator('#banner-stack')).toContainText('Scheduled maintenance Friday');
  await page.getByRole('button', { name: /Dismiss: Scheduled maintenance/ }).click(); await page.reload(); await expect(page.locator('#banner-stack')).toBeHidden();
});

test('owner reviews an archive import, creates a draft, then adds a section and a release', async ({ page }) => {
  watch(page); await adminLogin(page); await tab(page, 'Import');
  const zip = buildZip([{ name: 'cool-tool/README.md', data: '# Cool Tool\n\nA tool that is cool.' }, { name: 'cool-tool/package.json', data: JSON.stringify({ name: 'cool-tool', description: 'Cool things, quickly', dependencies: { hono: '^4' } }) }]);
  await page.locator('#archive').setInputFiles({ name: 'cool-tool.zip', mimeType: 'application/zip', buffer: zip });
  await page.getByRole('button', { name: 'Inspect archive' }).click();
  await expect(page.getByRole('heading', { name: 'New project from this source' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Name .* Cool Tool/ })).toBeVisible(); await expect(page.getByText('Why these technologies?')).toBeVisible();
  await expect(page.getByText('Lifecycle and visibility are never imported.')).toBeVisible();
  await page.getByRole('button', { name: 'Create draft' }).click(); await expect(page.getByText('Draft project created.')).toBeVisible();
  await page.getByRole('button', { name: 'Open project' }).click(); await expect(page.getByRole('heading', { name: 'Edit Cool Tool' })).toBeVisible();
  await expect(page.getByText('archive:cool-tool')).toBeVisible();

  await page.getByLabel('Section heading').fill('Why it exists'); await page.getByLabel('Block type').selectOption('statement'); await page.getByLabel('Statement').fill('Small tools, done well.');
  await page.getByRole('button', { name: 'Add section' }).click(); await expect(page.getByText('Section added.')).toBeVisible(); await expect(page.getByText('Why it exists')).toBeVisible();
  const rel = page.locator('form', { hasText: 'Log release' }); await rel.getByLabel('Version').fill('0.1.0'); await rel.getByLabel('Title', { exact: true }).fill('First cut'); await rel.getByRole('button', { name: 'Log release' }).click(); await expect(page.getByText('Release logged.')).toBeVisible();
  await page.getByRole('button', { name: 'Duplicate as draft' }).click(); await expect(page.getByRole('heading', { name: 'Edit Cool Tool (copy)' })).toBeVisible();
});

test('settings: maintenance and motion are saved, earlier versions can be restored', async ({ page }) => {
  watch(page); await adminLogin(page); await tab(page, 'Settings');
  const motion = page.locator('form', { hasText: 'Motion intensity' }); await motion.getByLabel('Level').selectOption('SUBTLE'); await motion.getByRole('button', { name: 'Save' }).click(); await expect(motion.getByText('Saved. It is live now.')).toBeVisible();
  await motion.getByLabel('Level').selectOption('REDUCED'); await motion.getByRole('button', { name: 'Save' }).click(); await expect(motion.getByText('Saved. It is live now.')).toBeVisible();
  await motion.getByRole('button', { name: 'Show earlier versions' }).click(); await expect(motion.getByRole('button', { name: /Restore version/ }).first()).toBeVisible();
  await page.goto('/projects'); await expect(page.locator('html')).toHaveAttribute('data-motion', 'REDUCED');
  await adminLogin(page); await tab(page, 'Settings'); const m2 = page.locator('form', { hasText: 'Motion intensity' }); await m2.getByLabel('Level').selectOption('FULL'); await m2.getByRole('button', { name: 'Save' }).click(); await expect(m2.getByText('Saved. It is live now.')).toBeVisible();
  await page.getByRole('tab', { name: 'Integrations' }).click(); await expect(page.getByText(/Not configured. Replies cannot be sent/)).toBeVisible();
  await page.getByRole('tab', { name: 'Email templates' }).click(); await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Name').fill('Thanks'); await page.getByLabel('Subject').fill('Re: {{project}}'); await page.getByLabel('Body').fill('Hi {{name}}'); await page.getByRole('button', { name: 'Create' }).click(); await expect(page.getByText('Saved.')).toBeVisible();
});

test('reports, operations and the inbox reply box load and behave honestly', async ({ page, request }) => {
  watch(page);
  await request.post('/api/v1/inquiries', { data: { name: 'Ada', email: 'ada@example.test', message: 'Hello, I would like a quote please.' }, headers: { origin: 'http://localhost:4399' } });
  await adminLogin(page); await tab(page, 'Reports');
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible(); await expect(page.getByText(/^Project views/).first()).toBeVisible(); await expect(page.getByText(/Counts are events, not people/)).toBeVisible();
  await page.getByRole('button', { name: '30 days' }).click(); await expect(page.getByText(/\(30 days\)/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Announcements' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page speed (75th percentile)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Countries' })).toBeVisible();
  await expect(page.getByText(/^Project card clicks/).first()).toBeVisible();
  await request.post('/api/v1/events', { data: { type: 'WEB_VITAL', metric: 'LCP', value: 5200, path: '/about', visitId: 'v-admin-report' }, headers: { origin: 'http://localhost:4399' } });
  await request.post('/api/v1/events', { data: { type: 'WEB_VITAL', metric: 'CLS', value: 0.05, path: '/about', visitId: 'v-admin-report' }, headers: { origin: 'http://localhost:4399' } });
  await page.getByRole('button', { name: '7 days' }).click();
  await expect(page.getByRole('cell', { name: /^LCP/ })).toBeVisible();
  const lcpRow = page.getByRole('row', { name: /^LCP/ });
  await expect(lcpRow.getByRole('cell', { name: / ms$/ })).toBeVisible();
  await expect(lcpRow.getByRole('cell', { name: /^(Good|Needs work|Poor)$/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /^CLS/ }).getByRole('cell', { name: /^(Good|Needs work|Poor)$/ })).toBeVisible();
  await tab(page, 'Operations'); await expect(page.getByRole('heading', { name: 'Background jobs' })).toBeVisible(); await expect(page.getByRole('heading', { name: 'Media library' })).toBeVisible();
  await tab(page, 'Inquiries'); await page.locator('button.item').first().click();
  await expect(page.getByRole('heading', { name: 'Reply by email' })).toBeVisible();
  await page.getByLabel('Reply', { exact: true }).fill('Thanks for writing!'); await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText(/No email provider yet/)).toBeVisible();
});

test('unsaved changes: leaving a dirty editor asks first, and a saved editor leaves silently', async ({ page }) => {
  watch(page); await adminLogin(page); await tab(page, 'Content');
  const asked = []; let answer = 'dismiss';
  page.on('dialog', async (d) => { asked.push(d.message()); if (answer === 'accept') await d.accept(); else await d.dismiss(); });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const form = page.locator('form', { hasText: 'Excerpt' });
  await expect(form.getByText('Unsaved changes')).toBeHidden();
  await form.getByLabel('Title').fill('Draft in progress');
  await expect(form.getByText('Unsaved changes')).toBeVisible();

  await tab(page, 'Reports');
  await expect(page.getByRole('heading', { name: 'Journal', exact: true })).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/unsaved changes/i);
  await expect(form.getByLabel('Title')).toHaveValue('Draft in progress');

  await form.getByLabel('Slug').fill('unsaved-check');
  await form.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await tab(page, 'Reports');
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  expect(asked).toHaveLength(1);

  await tab(page, 'Content');
  await page.locator('button.item', { hasText: 'Draft in progress' }).click();
  await page.locator('form', { hasText: 'Excerpt' }).getByLabel('Excerpt').fill('changed');
  answer = 'accept';
  await tab(page, 'Projects');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  expect(asked).toHaveLength(2);
});
