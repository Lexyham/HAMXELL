import pg from 'pg';

const CHANNEL = 'hxc_cache_invalidate';

export function createCache({ pool, connectionString, instanceId = crypto.randomUUID(), maxEntries = 500, ttlMs = 60_000 }) {
  const store = new Map();
  let listener = null; let closed = false; let listening = false;
  const stats = { hits: 0, misses: 0, flushes: 0 };
  // Rendered HTML lives apart from API results so junk query strings cannot evict them.
  const pages = new Map(); let generation = 0;
  const flushAll = () => { store.clear(); pages.clear(); generation++; };

  const dropTags = (tags) => {
    // A page can draw on any content, so every invalidation drops all rendered HTML.
    pages.clear(); generation++;
    if (tags.includes('*')) return store.clear();
    for (const [k, e] of store) if (tags.some((t) => e.tags.has(t))) store.delete(k);
  };

  async function connectListener() {
    if (closed) return;
    listener = new pg.Client({ connectionString });
    listener.on('error', () => { listening = false; scheduleReconnect(); });
    listener.on('end', () => { listening = false; scheduleReconnect(); });
    listener.on('notification', (msg) => {
      try {
        const p = JSON.parse(msg.payload);
        if (p.origin === instanceId) return;
        dropTags(p.tags);
      } catch { flushAll(); stats.flushes++; }
    });
    try { await listener.connect(); await listener.query(`LISTEN ${CHANNEL}`); listening = true; flushAll(); stats.flushes++; }
    catch { scheduleReconnect(); }
  }
  let timer = null;
  function scheduleReconnect() {
    if (closed || timer) return;
    flushAll(); stats.flushes++;
    timer = setTimeout(() => { timer = null; connectListener(); }, 1000);
  }

  return {
    start: connectListener,
    async stop() { closed = true; clearTimeout(timer); if (listener) await listener.end().catch(() => {}); },
    get listening() { return listening; },
    clear() { flushAll(); },
    getPage(key) {
      const e = listening ? pages.get(key) : null;
      return e && e.exp > Date.now() ? e.body : null;
    },
    get generation() { return generation; },
    // Refused if anything was invalidated while the page was rendering.
    setPage(key, body, startedAt) {
      if (!listening || startedAt !== generation) return;
      if (pages.size >= 200) pages.delete(pages.keys().next().value);
      pages.set(key, { body, exp: Date.now() + ttlMs });
    },
    stats,
    async remember(key, tags, loader) {
      const hit = store.get(key);
      if (hit && hit.exp > Date.now()) { stats.hits++; return hit.value; }
      stats.misses++;
      const value = await loader();
      if (store.size >= maxEntries) store.delete(store.keys().next().value);
      store.set(key, { value, tags: new Set(tags), exp: Date.now() + ttlMs });
      return value;
    },
    async invalidate(tags) {
      dropTags(tags);
      await pool.query('SELECT pg_notify($1, $2)', [CHANNEL, JSON.stringify({ origin: instanceId, tags })]);
    },
  };
}
