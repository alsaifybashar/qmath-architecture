import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTokenVerifier, type Claims } from '@qmath/authz';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type pg from 'pg';
import { parse } from 'yaml';

export const SUPABASE_URL = 'http://127.0.0.1:54321';
const ISSUER = `${SUPABASE_URL}/auth/v1`;

// A local ES256 key stands in for the project JWKS, so the real verifier (signature, iss, aud, role) runs.
const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
export const verify = createTokenVerifier({ supabaseUrl: SUPABASE_URL, keys: async () => keys.publicKey });

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function signToken(claims: Claims, key: KeyObject = keys.privateKey): string {
  const input = `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64(claims)}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

export const otherKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;

export interface SignedIn {
  authId: string;
  uid: string;
  /** The claims Supabase Auth would sign after the hook ran; `authAgeSec` sets the `amr` sign-in time. */
  token: (opts?: { authAgeSec?: number; drop?: string[] }) => string;
}

/** Creates a synthetic auth user and runs the custom access-token hook as Supabase Auth does on sign-in. */
export async function signIn(owner: pg.Client, nowMs: number, label: string): Promise<SignedIn> {
  const authId = (await owner.query<{ id: string }>(`insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id`, [`${label}@example.invalid`]))
    .rows[0]?.id as string;
  const nowSec = Math.floor(nowMs / 1000);
  const claims = (await runHook(owner, { user_id: authId, claims: { sub: authId, aud: 'authenticated', role: 'authenticated', iss: ISSUER } })) as Claims;
  const uid = claims['qm:uid'] as string;
  return {
    authId,
    uid,
    token: ({ authAgeSec = 60, drop = [] } = {}) => {
      const signed = { ...claims, exp: nowSec + 3600, iat: nowSec, amr: [{ method: 'password', timestamp: nowSec - authAgeSec }] };
      return signToken(Object.fromEntries(Object.entries(signed).filter(([name]) => !drop.includes(name))));
    },
  };
}

/** Calls profile.access_token_hook as the owner; that `supabase_auth_admin` (Supabase Auth) may execute it is checked in the test. */
export async function runHook(owner: pg.Client, event: unknown): Promise<unknown> {
  const { rows } = await owner.query<{ r: { claims: unknown } }>('select profile.access_token_hook($1::jsonb) as r', [JSON.stringify(event)]);
  return rows[0]?.r.claims;
}

const dir = fileURLToPath(new URL('../../../../contracts/openapi/', import.meta.url));
const ajv = new Ajv2020.default({ strict: false, allErrors: true });
(addFormats as unknown as { default: (a: unknown) => void }).default(ajv);
for (const file of ['shared.yaml', 'profile.yaml']) {
  ajv.addSchema({ ...(parse(readFileSync(dir + file, 'utf8')) as object), $id: `https://qmath.test/openapi/${file}` });
}

/** Validates `value` against a component schema of `profile.yaml` (or `shared.yaml#Health`). */
export function contractErrors(schema: string, value: unknown): string[] {
  const file = schema === 'Health' ? 'shared.yaml' : 'profile.yaml';
  const validate = ajv.getSchema(`https://qmath.test/openapi/${file}#/components/schemas/${schema}`);
  if (!validate) throw new Error(`no schema ${schema}`);
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? ''}`);
}
