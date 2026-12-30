/** Only picks which links the shared header shows. It reads no session, since renewing one calls Supabase and lessons must render without it. */
export const hasSessionCookie = (cookies: readonly { name: string }[]): boolean => cookies.some(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name));
