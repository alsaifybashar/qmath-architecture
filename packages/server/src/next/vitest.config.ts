import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Run by the apps' `test` scripts (`vitest run --config <this file>`), because the package's own config only covers test/.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    include: ['*.test.ts'],
    environment: 'node',
  },
});
