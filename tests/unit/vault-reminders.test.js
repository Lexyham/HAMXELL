import { describe, expect, it, vi } from 'vitest';
import { registerVaultReminderJobs } from '../../server/src/modules/vault/vault-reminders.js';

const configure = ({ emailAddress = 'owner@example.test', secrets = [], sent = true } = {}) => {
  const handlers = new Map();
  const enqueue = vi.fn();
  const expiring = vi.fn(async () => secrets);
  const sendSystem = vi.fn(async () => ({ sent, reason: sent ? null : 'EMAIL_NOT_CONFIGURED' }));
  registerVaultReminderJobs({
    jobs: { register: (name, handler) => handlers.set(name, handler), enqueue },
    vault: { expiring },
    email: { sendSystem },
    config: { VAULT_REMINDER_TO: emailAddress },
  });
  return { handlers, enqueue, expiring, sendSystem };
};

describe('Vault expiry reminders', () => {
  it('queues non-expired secrets without including labels or secret values', async () => {
    const expiresAt = '2027-01-01T00:00:00.000Z';
    const { handlers, enqueue, expiring } = configure({ secrets: [
      { id: 'secret-1', environment: 'PROD', expiresAt, expired: false, label: 'Production token', value: 'must-not-leak' },
      { id: 'secret-2', environment: 'DEV', expiresAt, expired: true },
    ] });

    await handlers.get('vault.reminders')();

    expect(expiring).toHaveBeenCalledWith(14);
    expect(enqueue).toHaveBeenCalledOnce();
    expect(enqueue).toHaveBeenCalledWith('vault.remind', { environment: 'PROD', expiresAt }, {
      idempotencyKey: `vault.remind:secret-1:${expiresAt}`,
    });
    expect(JSON.stringify(enqueue.mock.calls)).not.toContain('must-not-leak');
    expect(JSON.stringify(enqueue.mock.calls)).not.toContain('Production token');
  });

  it('does not query or enqueue reminders when no recipient is configured', async () => {
    const { handlers, enqueue, expiring } = configure({ emailAddress: '' });

    await handlers.get('vault.reminders')();

    expect(expiring).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('sends generic reminder content and retries when delivery is unavailable', async () => {
    const { handlers, sendSystem } = configure({ sent: false });
    const payload = { environment: 'STAGING', expiresAt: '2027-01-02T00:00:00.000Z' };

    await expect(handlers.get('vault.remind')(payload)).rejects.toThrow('EMAIL_NOT_CONFIGURED');

    expect(sendSystem).toHaveBeenCalledWith({
      to: 'owner@example.test',
      subject: 'A Vault credential expires soon',
      text: 'A STAGING credential expires on 2027-01-02. Open the Vault and choose Expiring to see which one.',
    });
    expect(JSON.stringify(sendSystem.mock.calls)).not.toContain('secret-');
  });
});