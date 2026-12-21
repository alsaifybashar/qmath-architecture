// `node users.mjs <count> <out.json>`: synthetic students through the Auth admin API, each signed in once (the access-token
// hook maps it to a qmathUserId), written as [{ token }] for k6. Addresses are random on the reserved .test domain.
// Needs API_URL, ANON_KEY and SERVICE_ROLE_KEY. Refuses a non-loopback API_URL unless QMATH_LOAD_REMOTE_OK=yes, which is
// set only for the dev run the maintainer has approved (docs/operations/load-test-report.md).
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [countArg, out] = process.argv.slice(2);
const count = Number(countArg);
const { API_URL: api = '', ANON_KEY: anon = '', SERVICE_ROLE_KEY: service = '' } = process.env;
if (!Number.isInteger(count) || count < 1 || !out) throw new Error('usage: users.mjs <count> <out.json>');
if (new URL(api).hostname !== '127.0.0.1' && process.env['QMATH_LOAD_REMOTE_OK'] !== 'yes') {
  throw new Error(`${api} is not loopback: a remote run needs the maintainer's OK and QMATH_LOAD_REMOTE_OK=yes`);
}

const json = { 'content-type': 'application/json' };
async function student() {
  const email = `load-${randomUUID()}@qmath.test`;
  const password = randomBytes(24).toString('base64url');
  const created = await fetch(`${api}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { ...json, apikey: service, authorization: `Bearer ${service}` },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!created.ok) throw new Error(`Auth admin create user answered ${created.status}`);
  const signedIn = await fetch(`${api}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { ...json, apikey: anon },
    body: JSON.stringify({ email, password }),
  });
  if (!signedIn.ok) throw new Error(`password sign-in answered ${signedIn.status}`);
  return { token: (await signedIn.json()).access_token };
}

const users = [];
// Ten at a time: Auth's sign-in rate limit is per IP.
for (let i = 0; i < count; i += 10) {
  users.push(...(await Promise.all(Array.from({ length: Math.min(10, count - i) }, student))));
}
writeFileSync(out, JSON.stringify(users), { mode: 0o600 });
console.log(`${users.length} students in ${out}`);
