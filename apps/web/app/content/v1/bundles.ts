import { problems } from '@qmath/server';
import { PREMIUM_PREFIX, publicBundle } from '@qmath/modules/content/premium-access';
import { premiumDecision } from './premium';

const STORAGE_TIMEOUT_MS = 5_000;

/**
 * Serves a static bundle from the public Storage bucket `content-published` with the cache headers of api.md §3, so the
 * Vercel CDN keeps lessons available while Supabase is down. Premium paths are checked again here, behind the middleware.
 */
export async function serveBundle(request: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const { pathname } = new URL(request.url);
  let bundle;
  if (pathname.startsWith(PREMIUM_PREFIX)) {
    const decision = premiumDecision(request);
    if (!decision.ok) throw decision.problem;
    bundle = decision;
  } else {
    bundle = publicBundle(pathname);
    if (!bundle) throw problems.notFound();
  }
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  if (!supabaseUrl) throw problems.dependencyUnavailable({ detail: 'NEXT_PUBLIC_SUPABASE_URL is not set.' });

  let upstream: Response;
  try {
    upstream = await fetchImpl(`${supabaseUrl}/storage/v1/object/public/content-published/${bundle.objectKey}`, {
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
  } catch {
    throw problems.dependencyUnavailable();
  }
  // Storage answers a missing object with 400 or 404, depending on its version.
  if (upstream.status === 400 || upstream.status === 404) throw problems.notFound();
  // A 5xx lets the CDN fall back to its stale copy (stale-if-error).
  if (!upstream.ok) throw problems.dependencyUnavailable();
  return new Response(upstream.body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': bundle.cacheControl },
  });
}
