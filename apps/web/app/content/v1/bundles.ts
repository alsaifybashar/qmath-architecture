import { problems } from '@qmath/server';
import { logJson } from '@qmath/server/next';
import { PREMIUM_BUCKET, PREMIUM_PREFIX, premiumReadTokenProblem, publicBundle } from '@qmath/modules/content/premium-access';
import { premiumDecision } from './premium';

const STORAGE_TIMEOUT_MS = 5_000;

/**
 * Serves a static bundle with the cache headers of api.md §3, so the Vercel CDN keeps lessons available while Supabase
 * is down. Free bundles come from the public bucket `content-published`. Premium ones are checked again here, behind the
 * middleware, and read from the private `content-premium` with `CONTENT_PREMIUM_READ_TOKEN`, a token that can read
 * that bucket and nothing else; the Storage S3 key and `service_role` stay off this request path.
 */
export async function serveBundle(request: Request, fetchImpl: typeof fetch = fetch, nowMs = Date.now()): Promise<Response> {
  const { pathname } = new URL(request.url);
  const premium = pathname.startsWith(PREMIUM_PREFIX);
  let bundle;
  if (premium) {
    const decision = premiumDecision(request, nowMs);
    if (!decision.ok) throw decision.problem;
    bundle = decision;
  } else {
    bundle = publicBundle(pathname);
    if (!bundle) throw problems.notFound();
  }
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  if (!supabaseUrl) throw problems.dependencyUnavailable({ detail: 'NEXT_PUBLIC_SUPABASE_URL is not set.' });

  let url = `${supabaseUrl}/storage/v1/object/public/content-published/${bundle.objectKey}`;
  let headers: Record<string, string> = {};
  if (premium) {
    const token = process.env['CONTENT_PREMIUM_READ_TOKEN'];
    const tokenProblem = premiumReadTokenProblem(token, nowMs);
    if (tokenProblem) {
      logJson({ level: 'error', msg: 'premium read token unusable', reason: tokenProblem });
      throw problems.dependencyUnavailable();
    }
    url = `${supabaseUrl}/storage/v1/object/authenticated/${PREMIUM_BUCKET}/${bundle.objectKey}`;
    headers = { authorization: `Bearer ${token}`, apikey: process.env['SUPABASE_ANON_KEY'] ?? '' };
  }

  let upstream: Response;
  try {
    upstream = await fetchImpl(url, { headers, signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS) });
  } catch {
    throw problems.dependencyUnavailable();
  }
  if (!upstream.ok) {
    // Storage wraps most errors in a 400 whose body carries the real status: 404 not found, 403 a rejected token;
    // the gateway answers a bad apikey with a plain 401.
    const status = upstream.status === 400 ? await storageStatus(upstream) : String(upstream.status);
    if (status === '404') throw problems.notFound();
    if (premium && (status === '401' || status === '403')) logJson({ level: 'error', msg: 'premium read token unusable', reason: 'rejected' });
    // A 5xx lets the CDN fall back to its stale copy (stale-if-error).
    throw problems.dependencyUnavailable();
  }
  return new Response(upstream.body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': bundle.cacheControl },
  });
}

async function storageStatus(response: Response): Promise<string | undefined> {
  try {
    return String(((await response.json()) as { statusCode?: unknown }).statusCode);
  } catch {
    return undefined;
  }
}
