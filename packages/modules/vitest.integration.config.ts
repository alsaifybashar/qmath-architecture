import { defineConfig } from 'vitest/config';

// `test:integration -- <module>` runs only test/integration/<module>/ and fails when it holds no tests.
const run = process.argv.indexOf('run');
const filters = run === -1 ? [] : process.argv.slice(run + 1).filter((a) => /^[a-z]+$/.test(a));
if (filters.length > 1) throw new Error(`test:integration takes one module, got ${filters.join(' ')}`);
const module = filters[0];

export default defineConfig({
  test: {
    dir: 'test/integration',
    include: module === undefined ? ['**/*.test.ts'] : [`${module}/**/*.test.ts`],
    passWithNoTests: false,
    // Files share one database and the content publisher's global advisory lock, so they run one at a time.
    fileParallelism: false,
  },
});
