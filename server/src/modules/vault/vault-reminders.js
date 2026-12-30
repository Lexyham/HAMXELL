export function registerVaultReminderJobs({ jobs, vault, email, config }) {
  jobs.register('vault.reminders', async () => {
    if (!config.VAULT_REMINDER_TO) return;
    for (const secret of await vault.expiring(14)) {
      if (!secret.expired) {
        await jobs.enqueue('vault.remind', { environment: secret.environment, expiresAt: secret.expiresAt }, {
          idempotencyKey: `vault.remind:${secret.id}:${secret.expiresAt}`,
        });
      }
    }
  });

  jobs.register('vault.remind', async ({ environment, expiresAt }) => {
    const result = await email.sendSystem({
      to: config.VAULT_REMINDER_TO,
      subject: 'A Vault credential expires soon',
      text: `A ${environment} credential expires on ${expiresAt.slice(0, 10)}. Open the Vault and choose Expiring to see which one.`,
    });
    if (!result.sent) throw new Error(result.reason);
  });
}