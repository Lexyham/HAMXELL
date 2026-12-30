import { describe, it, expect } from 'vitest';
import { parseSchema, renderSchema, parseRoutes, parseEnv, generateAll } from '../../scripts/gen-docs.mjs';
import fs from 'node:fs';

const SCHEMA = `
const id = () => uuid('id').primaryKey().default(sql\`gen_random_uuid()\`);
export const things = pgTable('things', {
  id: id(),
  name: text('name').notNull().default(''),
  ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
  a: text('a_col'), b: integer('b_col').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('things_name_uq').on(t.name), index('things_owner_idx').on(t.ownerId)]);
const dictionary = (name) => pgTable(name, {
  id: id(),
  slug: text('slug').notNull(),
}, (t) => [uniqueIndex(\`\${name}_slug_uq\`).on(t.slug)]);
export const tags = dictionary('tags');
`;

describe('schema doc parser', () => {
  const t = parseSchema(SCHEMA);
  it('finds direct and dictionary tables', () => { expect(t.map((x) => x.table)).toEqual(['tags', 'things']); });
  it('keeps source order, expands helpers and reads attributes', () => {
    const things = t.find((x) => x.table === 'things');
    expect(things.columns.map((c) => c.name)).toEqual(['id', 'name', 'owner_id', 'a_col', 'b_col', 'created_at']);
    expect(things.columns[2].notes).toContain('references users.id (on delete cascade)');
    expect(things.columns[1].notes).toContain('not null');
    expect(things.indexes).toEqual(['unique things_name_uq (name)', 'things_owner_idx (ownerId)']);
  });
  it('names dictionary indexes after the table', () => { expect(t.find((x) => x.table === 'tags').indexes[0]).toContain('tags_slug_uq'); });
  it('renders a table per entry', () => { expect(renderSchema(t)).toContain('## things'); });
});

describe('route doc parser', () => {
  const routes = parseRoutes([
    { file: 'server/src/modules/x/x.routes.js', src: "export function adminCmsRoutes() {\n r.get('/journal', h);\n r.post('/journal/:id', h);\n}\nexport function publicCmsRoutes() {\n r.get('/pages/:key', h);\n}" },
    { file: 'server/src/app/createApp.js', src: "v1.post('/inquiries', h);\nguarded.get('/health', h);\napp.get('/media/:id', h);" },
  ]);
  it('prefixes by mount and access', () => {
    expect(routes.find((r) => r.path === '/api/admin/journal')).toMatchObject({ method: 'GET', access: 'owner session + CSRF' });
    expect(routes.find((r) => r.path === '/api/v1/pages/:key').access).toBe('public');
    expect(routes.find((r) => r.path === '/api/v1/inquiries').method).toBe('POST');
  });
  it('skips non-API app routes and dedupes', () => { expect(routes.some((r) => r.path === '/media/:id')).toBe(false); expect(routes).toHaveLength(5); });
});

describe('env doc parser', () => {
  it('reads types, defaults and optionals', () => {
    const v = parseEnv("const schema = z.object({\n  PORT: z.coerce.number().int().default(4321),\n  S3_BUCKET: z.string().optional(),\n  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),\n});");
    expect(v).toEqual([
      { key: 'PORT', type: 'integer', def: '4321', optional: false },
      { key: 'S3_BUCKET', type: 'string', def: '', optional: true },
      { key: 'STORAGE_DRIVER', type: 'one of: local | s3', def: 'local', optional: false },
    ]);
  });
});

describe('checked-in generated docs', () => {
  it('are up to date with the code', () => {
    for (const [rel, text] of Object.entries(generateAll())) expect(fs.readFileSync(rel, 'utf8') === text, `${rel} is stale: run npm run docs:gen`).toBe(true);
  });
});
