import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { boot } from '../helpers.js';
import { createAlerts } from '../../server/src/modules/alerts/alerts.js';

let t;
beforeAll(async () => { t = await boot({}); });
afterAll(async () => { await t.stop(); });

describe('route-level permission matrix', () => {
  it('refuses every private route without a session', async () => {
    const routes = [...new Set(t.app.routes.filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/admin/') && !r.path.startsWith('/api/admin/auth/')).map((r) => `${r.method} ${r.path}`))];
    expect(routes.length).toBeGreaterThan(30);
    const open = [];
    for (const route of routes) {
      const [method, path] = route.split(' ');
      const res = await t.app.request(path.replace(/:\w+(\{[^}]*\})?/g, '00000000-0000-4000-8000-000000000000'), { method });
      if (![401, 403].includes(res.status)) open.push(`${route} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  });
});

describe('security alerts', () => {
  it('sends watched events once per window', () => {
    const sent = [];
    const a = createAlerts({ url: 'https://hooks.example/x', fetchImpl: async (_u, i) => { sent.push(i.body); } });
    a.onAudit('auth.password.changed'); a.onAudit('auth.password.changed'); a.onAudit('ai.suggest');
    expect(sent).toHaveLength(1);
  });
});
