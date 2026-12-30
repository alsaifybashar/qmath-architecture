import { defineConfig } from 'vitest/config';

// tsconfig keeps `jsx: preserve` for Next; tests compile JSX themselves so components can be rendered.
// A test that times out leaves its page behind and fails the ones after it, so the limit leaves room for a busy machine.
export default defineConfig({ oxc: { jsx: { runtime: 'automatic' } }, test: { testTimeout: 20_000 } });
