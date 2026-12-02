import assert from 'node:assert/strict';
import { test } from 'node:test';
import config from '../index.js';

test('exports a flat config array', () => {
  assert.ok(Array.isArray(config));
  assert.ok(config.length > 0);
});

test('enforces strict rules', () => {
  const rules = Object.assign({}, ...config.map((c) => c.rules ?? {}));
  assert.equal(rules.eqeqeq?.[0] ?? rules.eqeqeq, 'error');
  assert.equal(rules['@typescript-eslint/consistent-type-imports'], 'error');
});
