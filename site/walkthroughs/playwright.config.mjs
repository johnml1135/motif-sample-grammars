import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
// Firefox and WebKit walk the parts that lean most on the browser: the parser, the Scratchpad and a
// large grammar. Chromium walks everything.
const CORE = /(try-a-word|scratchpad|large-grammar|guide-words)\.walk\.mjs$/;

export default defineConfig({
  testDir: '.',
  testMatch: '*.walk.mjs',
  outputDir: './results/traces',
  fullyParallel: true,
  forbidOnly: CI,
  // One retry, so that one slow moment on a shared runner does not stop a publish. A test that
  // needed it is listed as "flaky" in the report and annotated on the run.
  retries: CI ? 1 : 0,
  workers: CI ? 2 : 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: CI
    ? [['list'], ['github'], ['html', { outputFolder: './results/report', open: 'never' }], ['./support/flaky-reporter.mjs']]
    : [['list'], ['./support/flaky-reporter.mjs']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testMatch: CORE, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testMatch: CORE, use: { ...devices['Desktop Safari'] } },
  ],
});
