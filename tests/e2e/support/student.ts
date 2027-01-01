import { randomBytes, randomUUID } from 'node:crypto';
import { WEB_URL, type Stack } from './stack.js';

/** As the sign-up form leaves them; the first sign-in on the site moves them to the profile. */
const DETAILS = { firstName: 'Test', lastName: 'Student', dateOfBirth: '2004-02-29', university: 'Linköpings universitet', studyYear: 2, program: 'Applied Physics' };

export interface Student {
  /** `qm:uid`, the qmathUserId. */
  userId: string;
  /** `sub`, the Supabase Auth user ID. */
  authUserId: string;
  email: string;
  password: string;
  /** A password sign-in: a fresh session, so routes that need auth_time ≤ 5 min accept it. Throws when Auth refuses. */
  signIn(): Promise<void>;
  /** Calls a student route with the current access token. */
  api(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
}

/**
 * A new synthetic student per call: a confirmed Supabase Auth user with a random address and password, signed in once.
 * The address is on the notifications suppression list first, so no email job for it reaches the provider.
 */
export async function createStudent(stack: Stack): Promise<Student> {
  const email = `e2e-${randomUUID()}@qmath.test`;
  const password = randomBytes(24).toString('base64url');
  // The hash notifications checks at send time (addressHash in notifications/dispatcher/email.ts).
  await stack.sql(
    `insert into notifications.suppressions (suppression_id, address_sha256, reason)
     values (profile.new_ulid(), sha256(convert_to(lower(trim($1)), 'UTF8')), 'complaint')`,
    [email],
  );
  const created = await fetch(`${stack.apiUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: stack.serviceRoleKey, authorization: `Bearer ${stack.serviceRoleKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { displayName: 'Test Student', locale: 'en', details: DETAILS } }),
  });
  if (!created.ok) throw new Error(`Auth admin create user answered ${created.status}`);

  let token = '';
  const signIn = async () => {
    const res = await fetch(`${stack.apiUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: stack.anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw new Error(`password sign-in answered ${res.status}`);
    token = ((await res.json()) as { access_token: string }).access_token;
  };
  // The first sign-in runs the access-token hook, which maps the auth user to a new qmathUserId (user.created).
  await signIn();
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub: string; 'qm:uid': string };

  return {
    userId: claims['qm:uid'],
    authUserId: claims.sub,
    email,
    password,
    signIn,
    async api(method, path, body) {
      const res = await fetch(`${WEB_URL}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>) };
    },
  };
}
