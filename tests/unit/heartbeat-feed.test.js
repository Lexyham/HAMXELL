import { describe, it, expect } from 'vitest';
import { workerStatus } from '../../server/src/modules/jobs/heartbeat.js';
import { buildJsonFeed } from '../../server/src/modules/cms/jsonfeed.js';

const NOW = 1_700_000_000_000;

describe('worker heartbeat', () => {
  it('is healthy and not running when the worker was never started', () => {
    expect(workerStatus({ started: false, lastTickAt: null, oldestQueuedAt: null }, NOW)).toEqual({ running: false, healthy: true, lastTickAgeSeconds: null, oldestQueuedAgeSeconds: null });
  });
  it('is healthy with a recent tick and no backlog', () => {
    const s = workerStatus({ started: true, lastTickAt: NOW - 4000, oldestQueuedAt: null }, NOW);
    expect(s).toMatchObject({ running: true, healthy: true, lastTickAgeSeconds: 4 });
  });
  it('is unhealthy when the tick is stale', () => {
    expect(workerStatus({ started: true, lastTickAt: NOW - 31_000, oldestQueuedAt: null }, NOW).healthy).toBe(false);
  });
  it('is unhealthy when no tick has been recorded', () => {
    expect(workerStatus({ started: true, lastTickAt: null, oldestQueuedAt: null }, NOW).healthy).toBe(false);
  });
  it('is unhealthy when a due job has waited over ten minutes', () => {
    const s = workerStatus({ started: true, lastTickAt: NOW - 1000, oldestQueuedAt: NOW - 11 * 60_000 }, NOW);
    expect(s.healthy).toBe(false); expect(s.oldestQueuedAgeSeconds).toBe(660);
  });
  it('tolerates a short queue wait', () => {
    expect(workerStatus({ started: true, lastTickAt: NOW - 1000, oldestQueuedAt: NOW - 60_000 }, NOW).healthy).toBe(true);
  });
  it('never reports negative ages from clock skew', () => {
    expect(workerStatus({ started: true, lastTickAt: NOW + 5000, oldestQueuedAt: NOW + 5000 }, NOW)).toMatchObject({ lastTickAgeSeconds: 0, oldestQueuedAgeSeconds: 0 });
  });
});

describe('JSON Feed', () => {
  const feed = buildJsonFeed({ title: 'T', origin: 'https://x.example', path: '/journal', feedPath: '/journal/feed.json', items: [{ title: 'A', link: '/journal/a', date: '2026-01-02T03:04:05Z', text: 'hello' }, { title: 'B', link: '/journal/b', date: '2026-01-01T00:00:00Z' }] });
  it('follows JSON Feed 1.1', () => {
    expect(feed.version).toBe('https://jsonfeed.org/version/1.1');
    expect(feed.home_page_url).toBe('https://x.example/journal');
    expect(feed.feed_url).toBe('https://x.example/journal/feed.json');
  });
  it('gives every item an absolute id, url and ISO date', () => {
    expect(feed.items[0]).toEqual({ id: 'https://x.example/journal/a', url: 'https://x.example/journal/a', title: 'A', content_text: 'hello', date_published: '2026-01-02T03:04:05.000Z' });
    expect(feed.items[1].content_text).toBe('');
  });
});
