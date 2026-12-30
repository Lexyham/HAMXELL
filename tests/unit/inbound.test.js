import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { readMailgun, readSignedJson, isOptOut, isAutomated, ownText, parseAddress, sendFailureKind } from '../../server/src/modules/inbound/inbound.core.js';

const KEY = 'k'.repeat(32); const NOW = 1_800_000_000_000; const TS = String(NOW / 1000);
const mac = (v) => crypto.createHmac('sha256', KEY).update(v).digest('hex');
const mailgun = (o = {}) => ({ timestamp: TS, token: 'tok-1', signature: mac(`${o.timestamp ?? TS}${o.token ?? 'tok-1'}`), from: 'Ada <ADA@Example.com>', subject: 'Hi', 'body-plain': 'Hello', ...o });
const json = (body, ts = TS) => ({ rawBody: body, timestamp: ts, signature: mac(`${ts}.${body}`) });

describe('inbound rules', () => {
  it('verifies Mailgun signatures and freshness', () => {
    expect(readMailgun(mailgun(), KEY, NOW).message.from).toBe('ada@example.com');
    expect(readMailgun(mailgun({ signature: '0'.repeat(64) }), KEY, NOW).status).toBe(401);
    expect(readMailgun(mailgun({ signature: undefined }), KEY, NOW).status).toBe(401);
    expect(readMailgun(mailgun(), 'x'.repeat(32), NOW).status).toBe(401);
    expect(readMailgun(mailgun(), KEY, NOW + 10 * 3600_000).code).toBe('STALE_SIGNATURE');
  });
  it('verifies signed JSON over the raw body', () => {
    const body = JSON.stringify({ eventId: 'e1', from: 'a@b.co', subject: 's', text: 't' });
    expect(readSignedJson(json(body), KEY, NOW).ok).toBe(true);
    expect(readSignedJson({ ...json(body), rawBody: body.replace('"t"', '"u"') }, KEY, NOW).status).toBe(401);
    expect(readSignedJson(json(body), KEY, NOW + 301_000).code).toBe('STALE_SIGNATURE');
  });
  it('refuses malformed, incomplete and oversized messages', () => {
    for (const body of ['{', 'null', '{}', JSON.stringify({ eventId: 'e' }), JSON.stringify({ eventId: 'e', from: 'nope' })]) expect(readSignedJson(json(body), KEY, NOW).status).toBe(406);
    expect(readSignedJson(json('x'.repeat(300 * 1024)), KEY, NOW).status).toBe(413);
    expect(readMailgun(mailgun({ from: 'a@b.co\r\nBcc: c@d.co' }), KEY, NOW).status).toBe(406);
    expect(readMailgun(mailgun({ 'message-headers': 'not json' }), KEY, NOW).status).toBe(406);
    expect(readMailgun(mailgun({ 'body-plain': `a\u0000${'b'.repeat(60_000)}` }), KEY, NOW).message.text).toHaveLength(50_000);
  });
  it('reads opt-outs narrowly and ignores the quoted footer', () => {
    for (const text of ['UNSUBSCRIBE', 'stop.', 'Please unsubscribe me\n\nthanks', 'Unsubscribe\n> earlier']) expect(isOptOut({ subject: '', text })).toBe(true);
    for (const text of ["Don't stop, this is great", 'Yes please\n> reply with the single word UNSUBSCRIBE.', 'Sure.\nOn Tue, A wrote:\nunsubscribe']) expect(isOptOut({ subject: 'Re: x', text })).toBe(false);
    expect(isOptOut({ subject: 'Re: Unsubscribe', text: '' })).toBe(true);
    expect(ownText('hi\n-- \nsig')).toBe('hi');
  });
  it('recognises automated mail', () => {
    expect(isAutomated({ from: 'a@b.co', headers: { 'Auto-Submitted': 'auto-replied' } })).toBe(true);
    expect(isAutomated({ from: 'mailer-daemon@b.co' })).toBe(true);
    expect(isAutomated({ from: 'a@b.co', headers: { 'Auto-Submitted': 'no' } })).toBe(false);
  });
  it('parses addresses and classifies send failures', () => {
    expect(parseAddress('x')).toBeNull(); expect(parseAddress('A <a@b.co>')).toBe('a@b.co');
    expect([sendFailureKind('HTTP_429'), sendFailureKind('SMTP_451'), sendFailureKind('TIMEOUT'), sendFailureKind('HTTP_502'), sendFailureKind('HTTP_401')]).toEqual(['RETRY', 'RETRY', 'UNCERTAIN', 'UNCERTAIN', 'FAILED']);
  });
});
