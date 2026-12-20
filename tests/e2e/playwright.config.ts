import { defineConfig } from '@playwright/test';
import { hasLocalStack, webIsUp } from './support/stack.js';

// `pnpm --filter @qmath/e2e run test -- gdpr` reaches Playwright as `playwright test -- gdpr`, and Playwright leaves the
// words after `--` to the config: each one names a suite folder to run. Workers see no `--`, so they skip the check.
const dash = process.argv.indexOf('--');
const suites = dash === -1 ? [] : process.argv.slice(dash + 1);
// A named run is a gate and must not pass on skipped tests; a bare run (turbo `test`, CI) skips without a stack.
if (suites.length > 0 && !(hasLocalStack && (await webIsUp()))) {
  throw new Error('e2e needs pnpm dev:setup and pnpm dev (docs/operations/local-dev.md)');
}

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
