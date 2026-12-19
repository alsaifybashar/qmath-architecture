import { defineConfig } from '@playwright/test';

// `pnpm --filter @qmath/e2e run test -- gdpr` reaches Playwright as `playwright test -- gdpr`, and Playwright leaves the
// words after `--` to the config: each one names a suite folder to run.
const dash = process.argv.indexOf('--');
const suites = dash === -1 ? [] : process.argv.slice(dash + 1);

export default defineConfig({
  testDir: '.',
  testMatch: suites.length === 0 ? '**/*.spec.ts' : suites.map((suite) => `${suite}/**/*.spec.ts`),
  // One stack and shared queues: suites run one at a time, in file order.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  reporter: 'list',
  // Under node_modules so it stays git-ignored.
  outputDir: 'node_modules/.playwright',
});
