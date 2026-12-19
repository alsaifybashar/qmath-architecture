import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface ContextPack {
  /** The pack JSON as published, injected as-is after the system prompt. */
  text: string;
  topicIds: string[];
}

/** Loads the lesson context pack for one lesson version, or `undefined` when there is none. */
export type LoadPack = (lessonId: string, version: number) => Promise<ContextPack | undefined>;

// ADR-0016: at most 3k tokens; about 3 characters per token, as content's publisher estimates.
const MAX_PACK_CHARS = 9_000;
const CACHE_SIZE = 200;
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/;

/**
 * Packs from the private `content-assets` bucket (`context-packs/{lessonId}/{version}.json`, written by content's
 * publisher) through the Storage S3 protocol, cached in memory per function instance (ADR-0035). Packs are immutable,
 * so a cached pack never goes stale. A pack that is too large or malformed is skipped, not fatal.
 */
export function s3PackLoader(env: Record<string, string | undefined> = process.env, get?: (key: string) => Promise<string | undefined>): LoadPack {
  const cache = new Map<string, ContextPack>();
  let client: S3Client | undefined;
  const fetchText =
    get ??
    (async (key: string) => {
      const endpoint = env['SUPABASE_S3_ENDPOINT'];
      const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
      const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
      if (!endpoint || !accessKeyId || !secretAccessKey) return undefined;
      client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-central-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
      // 1 s: the pack loads in parallel with the pre-flight and must not hold up the first frame.
      const out = await client.send(new GetObjectCommand({ Bucket: 'content-assets', Key: key }), { abortSignal: AbortSignal.timeout(1_000) });
      return out.Body?.transformToString();
    });

  return async (lessonId, version) => {
    const key = `context-packs/${lessonId}/${version}.json`;
    const hit = cache.get(key);
    if (hit) return hit;
    const text = await fetchText(key);
    if (!text || text.length > MAX_PACK_CHARS) return undefined;
    let topicIds: string[] = [];
    try {
      const parsed = JSON.parse(text) as { topicIds?: unknown };
      if (Array.isArray(parsed.topicIds)) topicIds = parsed.topicIds.filter((t): t is string => typeof t === 'string' && OPAQUE_ID.test(t)).slice(0, 50);
    } catch {
      return undefined;
    }
    const pack = { text, topicIds };
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
    cache.set(key, pack);
    return pack;
  };
}
