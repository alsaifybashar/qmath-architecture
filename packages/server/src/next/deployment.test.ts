import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe.each(['web', 'admin'])('apps/%s/vercel.json', (app) => {
  const path = fileURLToPath(new URL(`../../../../apps/${app}/vercel.json`, import.meta.url));
  const config = JSON.parse(readFileSync(path, 'utf8')) as { regions?: string[]; framework?: string };

  it('pins functions to arn1 (Stockholm) only', () => {
    expect(config.regions).toEqual(['arn1']);
  });

  it('is a Next.js project', () => {
    expect(config.framework).toBe('nextjs');
  });
});
