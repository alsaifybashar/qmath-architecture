import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { AuthComponents, BillingComponents, ExamsOperations } from './index.js';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const apiMd = readFileSync(fileURLToPath(new URL('../../../../docs/architecture/contracts/api.md', import.meta.url)), 'utf8');

const SECTIONS: Record<string, { module: string; prefix: string }> = {
  '4.1': { module: 'profile', prefix: '/api/profile' },
  '4.2': { module: 'content', prefix: '/api/content' },
  '4.3': { module: 'exams', prefix: '/api/exams' },
  '4.4': { module: 'tutor', prefix: '/api/tutor' },
  '4.5': { module: 'analytics', prefix: '/api/analytics' },
  '4.6': { module: 'adaptive', prefix: '/api/adaptive' },
  '4.7': { module: 'planner', prefix: '/api/planner' },
  '4.8': { module: 'notifications', prefix: '/api/notifications' },
  '4.9': { module: 'gamification', prefix: '/api/gamification' },
  '4.10': { module: 'billing', prefix: '/api/billing' },
  '4.11': { module: 'admin', prefix: '/api/admin' },
  '4.12': { module: 'auth', prefix: '' },
};

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

interface Operation {
  operationId?: string;
  security?: Record<string, unknown>[];
  parameters?: { $ref?: string }[];
  responses?: Record<string, unknown>;
  'x-qmath-auth'?: string;
}
interface Doc {
  openapi: string;
  servers: { url: string }[];
  security?: Record<string, unknown>[];
  paths: Record<string, Record<string, Operation>>;
  components: { schemas?: Record<string, unknown> };
}

function loadDoc(name: string): Doc {
  return parse(readFileSync(`${packageRoot}openapi/${name}.yaml`, 'utf8')) as Doc;
}

function catalogue(): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  let section: string | null = null;
  for (const line of apiMd.split('\n')) {
    const heading = /^### (4\.\d+) /.exec(line);
    if (heading) section = heading[1] ?? null;
    else if (line.startsWith('## ')) section = null;
    if (!section || !(section in SECTIONS)) continue;
    const row = /^\|\s*([A-Z][A-Z /]*?)\s*\|\s*`([^`]+)`\s*\|/.exec(line);
    const module = SECTIONS[section]?.module;
    if (!row || !module || !row[1] || !row[2]) continue;
    const routes = result.get(module) ?? new Set<string>();
    result.set(module, routes);
    for (const method of row[1].split('/').map((m) => m.trim().toLowerCase())) routes.add(`${method} ${row[2]}`);
  }
  return result;
}

function documented(doc: Doc): Set<string> {
  const out = new Set<string>();
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const method of HTTP_METHODS) {
      if (item[method]) {
        out.add(`${method} ${path}`);
      }
    }
  }
  return out;
}

const expected = catalogue();

describe('api.md catalogue parsing', () => {
  it('finds every module section', () => {
    expect([...expected.keys()].sort()).toEqual(Object.values(SECTIONS).map((s) => s.module).sort());
  });

  it('finds the known number of routes', () => {
    const total = [...expected.values()].reduce((n, set) => n + set.size, 0);
    expect(total).toBeGreaterThan(100);
  });
});

describe.each(Object.values(SECTIONS))('$module OpenAPI document', ({ module, prefix }) => {
  const doc = loadDoc(module);

  it('is OpenAPI 3.1 with the expected server base path', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers[0]?.url).toBe(prefix === '' ? '/' : prefix);
  });

  it('contains exactly the routes of api.md section 4', () => {
    const want = expected.get(module) ?? new Set<string>();
    const have = documented(doc);
    expect([...want].filter((r) => !have.has(r))).toEqual([]);
    expect([...have].filter((r) => !want.has(r))).toEqual([]);
  });

  it('gives every operation a unique operationId, an auth annotation and security', () => {
    const ids = new Set<string>();
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!op) continue;
        const where = `${method} ${path}`;
        const id = op.operationId ?? '';
        expect(id, where).not.toBe('');
        expect(ids.has(id), `duplicate operationId ${where}`).toBe(false);
        ids.add(id);
        expect(op['x-qmath-auth'], where).toBeTruthy();
        expect(op.security ?? doc.security, where).toBeTruthy();
      }
    }
  });

  it('declares RFC 9457 errors through the shared components', () => {
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!op) continue;
        const responses = op.responses ?? {};
        const where = `${method} ${path}`;
        expect(responses['default'], where).toEqual({ $ref: 'shared.yaml#/components/responses/ProblemDefault' });
        expect(responses['401'], where).toEqual({ $ref: 'shared.yaml#/components/responses/Unauthenticated' });
      }
    }
  });
});

describe('shared components', () => {
  const shared = parse(readFileSync(`${packageRoot}openapi/shared.yaml`, 'utf8')) as {
    components: {
      schemas: { ProblemCode: { enum: string[] } };
      parameters: Record<string, { name: string; required?: boolean }>;
      responses: Record<string, { content?: Record<string, unknown> }>;
    };
  };

  it('lists every problem code from api.md section 2.3', () => {
    const table = apiMd.slice(apiMd.indexOf('| Code | Status | Meaning |'), apiMd.indexOf('### 2.4'));
    const codes = table
      .split('\n')
      .filter((line) => line.startsWith('| `'))
      .flatMap((line) => [...(line.split('|')[1] ?? '').matchAll(/`([A-Z_]+)`/g)].map((m) => m[1] ?? ''));
    expect(codes.length).toBeGreaterThan(15);
    expect(codes.filter((c) => !shared.components.schemas.ProblemCode.enum.includes(c))).toEqual([]);
  });

  it('serves problem responses as application/problem+json', () => {
    for (const name of ['BadRequest', 'Unauthenticated', 'Forbidden', 'NotFound', 'Conflict', 'TooManyRequests', 'ServiceUnavailable', 'ProblemDefault']) {
      expect(Object.keys(shared.components.responses[name]?.content ?? {}), name).toEqual(['application/problem+json']);
    }
  });

  it('defines optional and required Idempotency-Key parameters', () => {
    expect(shared.components.parameters['IdempotencyKey']).toMatchObject({ name: 'Idempotency-Key' });
    expect(shared.components.parameters['IdempotencyKey']?.required).not.toBe(true);
    expect(shared.components.parameters['IdempotencyKeyRequired']).toMatchObject({ name: 'Idempotency-Key', required: true });
  });
});

describe('mandatory Idempotency-Key routes (api.md section 2.5)', () => {
  const mandatory: [string, string, string][] = [
    ['exams', '/v1/exams', 'post'],
    ['exams', '/v1/exams/{attemptId}/submit', 'post'],
    ['billing', '/v1/checkout-session', 'post'],
    ['admin', '/v1/users/{userId}/refunds', 'post'],
    ['admin', '/v1/users/{userId}/subscription/cancel', 'post'],
  ];

  it.each(mandatory)('%s %s %s requires the header', (module, path, method) => {
    const op = loadDoc(module).paths[path]?.[method];
    expect(op?.parameters).toContainEqual({ $ref: 'shared.yaml#/components/parameters/IdempotencyKeyRequired' });
  });
});

describe('cursor pagination', () => {
  it('uses the shared cursor and limit parameters on list routes', () => {
    const op = loadDoc('notifications').paths['/v1/inbox']?.['get'];
    expect(op?.parameters).toEqual([
      { $ref: 'shared.yaml#/components/parameters/Cursor' },
      { $ref: 'shared.yaml#/components/parameters/Limit' },
    ]);
  });
});

describe('generated types', () => {
  it('are up to date with the OpenAPI documents', () => {
    expect(() => execFileSync('node', ['openapi/generate.mjs', '--check'], { cwd: packageRoot, stdio: 'pipe' })).not.toThrow();
  }, 60_000);

  it('expose request and response shapes at compile time', () => {
    const tokens: AuthComponents['schemas']['TokenResponse'] = { accessToken: 'a', idToken: 'i', expiresIn: 3600 };
    const checkout: BillingComponents['schemas']['CheckoutSessionRequest'] = { priceId: 'price_x', locale: 'en' };
    const idempotencyKey: ExamsOperations['startExam']['parameters']['header']['Idempotency-Key'] = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
    expect(tokens.expiresIn).toBe(3600);
    expect(checkout.locale).toBe('en');
    expect(idempotencyKey).toHaveLength(26);
  });
});
