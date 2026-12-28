/**
 * The `qm:uid` of the session, read in the browser from the sign-in cookie as @supabase/ssr writes it. The token is not verified:
 * the ID only tells this tab whose draft it holds, and the server decides on access. Undefined when signed out or unreadable.
 */
export function readOwner(cookie: string = document.cookie): string | undefined {
  try {
    const parts = cookie
      .split(';')
      .map((part) => part.trim().split(/=(.*)/s))
      .filter(([name]) => /^sb-.+-auth-token(\.\d+)?$/.test(name ?? ''))
      .sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? '', 'en', { numeric: true }));
    const decode = (text: string) => {
      const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))) as Record<string, unknown>;
    };
    const value = decodeURIComponent(parts.map((p) => p[1] ?? '').join(''));
    const { access_token: token } = decode(value.replace(/^base64-/, ''));
    const claims = decode(String(token).split('.')[1] ?? '');
    return typeof claims['qm:uid'] === 'string' ? claims['qm:uid'] : undefined;
  } catch {
    return undefined;
  }
}
