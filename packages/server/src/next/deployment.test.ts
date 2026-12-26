import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe.each(['web', 'admin'])('apps/%s/vercel.json', (app) => {
  const path = fileURLToPath(new URL(`../../../../apps/${app}/vercel.json`, import.meta.url));
  const config = JSON.parse(readFileSync(path, 'utf8')) as { regions?: string[]; framework?: string };

  it('pins functions to fra1 (Frankfurt) only', () => {
    expect(config.regions).toEqual(['fra1']);
  });

  it('is a Next.js project', () => {
    expect(config.framework).toBe('nextjs');
  });
});

describe.each(['apps/web', 'apps/admin', 'services/grader'])('%s/vercel.json', (project) => {
  it('builds no previews for the development loop (ADR-0057)', () => {
    const path = fileURLToPath(new URL(`../../../../${project}/vercel.json`, import.meta.url));
    const config = JSON.parse(readFileSync(path, 'utf8')) as { git?: unknown };
    expect(config.git).toEqual({ deploymentEnabled: { 'agent/*': false, 'loop/*': false } });
  });
});
