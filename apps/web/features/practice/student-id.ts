import { cookies } from 'next/headers';

/**
 * The `qm:uid` of the session, for the server to hand to a page that keeps sets on the device. The token is not verified here:
 * the ID only tells this browser whose set it holds, and never decides on access. Undefined when signed out or unreadable.
 * Read from the cookie as @supabase/ssr writes it, because its `getSession` would refresh an expired session again, after the middleware.
 */
export async function studentId(): Promise<string | undefined> {
  try {
    const parts = (await cookies()).getAll().filter(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name));
    const value = parts.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).map((c) => c.value).join('');
    const decode = (text: string) => JSON.parse(Buffer.from(text, 'base64url').toString()) as Record<string, unknown>;
    const { access_token: token } = decode(value.replace(/^base64-/, ''));
    const claims = decode(String(token).split('.')[1] ?? '');
    return typeof claims['qm:uid'] === 'string' ? claims['qm:uid'] : undefined;
  } catch {
    return undefined;
  }
}
