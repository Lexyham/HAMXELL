import { describe, it, expect } from 'vitest';
import { renderMarkdown, highlight } from '../../apps/web/src/lib/markdown.js';
import { journalCreateSchema, journalUpdateSchema, journalAdminQuerySchema, SETTING_SCHEMAS } from '../../shared/validation/cms.js';

describe('journal markdown', () => {
  it('renders the supported blocks and inline marks', () => {
    const html = renderMarkdown('## Title\n\nA **bold** and *soft* `x < y` [link](/projects).\n\n- one\n- two\n\n1. first\n\n> quoted\n\n---');
    for (const part of ['<h2>Title</h2>', '<strong>bold</strong>', '<em>soft</em>', '<code>x &lt; y</code>', '<a href="/projects" rel="noopener noreferrer">link</a>', '<ul><li>one</li><li>two</li></ul>', '<ol><li>first</li></ol>', '<blockquote><p>quoted</p></blockquote>', '<hr>']) expect(html).toContain(part);
  });
  it('never emits author HTML or unsafe link targets', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n[a](javascript:alert) [b](//evil.example) [c](data:text/html,x) [d](/\\evil.example)\n\n[e](https://x.example/"onmouseover="y)\n\n```"><img src=x>\ncode\n```');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/href="(?:javascript|data|\/\/|\/\\)/);
    expect(html).not.toContain('"onmouseover="');
  });
  it('keeps the older plain paragraph and fence behaviour', () => {
    expect(renderMarkdown('We shipped it.\n\n```js\nlet ok = true;```')).toContain('data-lang="js"');
    expect(renderMarkdown('```\nunclosed')).toContain('<p>');
    expect(renderMarkdown('In\n2024. it shipped.')).not.toContain('<ol');
  });
  it('highlights known languages without changing the text', () => {
    const code = 'const a = "<b>"; // note 1';
    const html = highlight(code, 'ts');
    expect(html).toContain('<span class="tok-keyword">const</span>');
    expect(html).toContain('<span class="tok-comment">// note 1</span>');
    const text = html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    expect(text).toBe(code);
    expect(highlight('<i>', 'unknown')).toBe('&lt;i&gt;');
  });
  it('renders only same-site media image references and uses the owner route in previews', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    expect(renderMarkdown(`![A diagram](/media/${id})`)).toContain(`<img class="journal-image" src="/media/${id}" alt="A diagram"`);
    expect(renderMarkdown(`![A diagram](/media/${id})`, { preview: true })).toContain(`/api/admin/media/${id}/raw`);
    expect(renderMarkdown('![remote](https://example.com/a.png)')).not.toContain('<img');
  });
});

describe('journal validation', () => {
  it('accepts the visibility states and keeps the legacy flag', () => {
    expect(journalCreateSchema.parse({ slug: 'ab', title: 'A' })).toMatchObject({ isPublished: false });
    expect(journalUpdateSchema.parse({ publicationStatus: 'UNLISTED', expectedRevision: 1 })).toEqual({ publicationStatus: 'UNLISTED', expectedRevision: 1 });
    expect(() => journalCreateSchema.parse({ slug: 'ab', title: 'A', publicationStatus: 'SECRET' })).toThrow();
  });
  it('validates the admin list query', () => {
    expect(journalAdminQuerySchema.parse({})).toEqual({ sort: 'updated' });
    expect(journalAdminQuerySchema.parse({ status: '' }).status).toBeUndefined();
    expect(() => journalAdminQuerySchema.parse({ sort: 'x' })).toThrow();
    expect(() => journalAdminQuerySchema.parse({ q: 'x'.repeat(101) })).toThrow();
  });
  it('upgrades existing site settings with safe defaults for new CMS controls', () => {
    const home = SETTING_SCHEMAS['site.home'].parse({ sections: ['flagship', 'capabilities', 'lab', 'contact'].map((id) => ({ id, visible: true })) });
    expect(home.heroTitle).toBe('Not just a portfolio.');
    const identity = SETTING_SCHEMAS['site.identity'].parse({ title: 'HAMXELL' });
    expect(identity.footerLinks).toHaveLength(3);
    const seo = SETTING_SCHEMAS['site.seo'].parse({});
    expect(seo).toMatchObject({ defaultOgImageMediaId: null, faviconMediaId: null });
  });
});
