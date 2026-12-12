import { createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';

/**
 * The session client for server components. Rendering cannot write cookies, so a token refreshed during render is
 * used for this request only; the next Server Action or route handler stores it.
 */
export async function pageSessionClient() {
  const store = await cookies();
  return createSessionClient({
    getAll: () => store.getAll(),
    set: (name, value, options) => {
      try {
        store.set(name, value, options);
      } catch {
        // Read-only during render (see above).
      }
    },
  });
}
