import { defineConfig, devices } from '@playwright/test';
const PORT = 4399; const ORIGIN = `http://localhost:${PORT}`;
const launchOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {};
export default defineConfig({
  testDir: './tests/e2e', timeout: 30_000, fullyParallel: false, workers: 1, retries: 0, reporter: [['list']],
  globalSetup: './tests/e2e/setup.js',
  use: { baseURL: ORIGIN, trace: 'retain-on-failure', launchOptions, reducedMotion: 'reduce' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ }],
  webServer: {
    command: 'bash -c "bash scripts/dev-db.sh && node server/src/main.js"', url: `${ORIGIN}/api/v1/health`, timeout: 60_000, reuseExistingServer: false,
    env: { PORT: String(PORT), PUBLIC_ORIGIN: ORIGIN, DATABASE_URL: 'postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_test', MEDIA_DIR: '/tmp/hxc-e2e-media', NODE_ENV: 'test', LOGIN_RATE_LIMIT: '500', PAGE_RATE_LIMIT: '1000' },
  },
});
