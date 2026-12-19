import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { problems } from '@qmath/server';

/** Returns a URL that accepts one PUT of exactly `sizeBytes` bytes of `contentType` to `content-assets/<key>`. */
export type SignAssetUpload = (key: string, contentType: string, sizeBytes: number, expiresInSec: number) => Promise<string>;

type Env = Record<string, string | undefined>;

/**
 * Presigns on Supabase Storage's S3 protocol with the Storage S3 key, never `service_role`. Signing is local, so no
 * network call and no breaker is needed. Content type and length are signed headers: an upload with another type or
 * size fails the signature. Unconfigured, it answers 503 DEPENDENCY_UNAVAILABLE.
 */
export function s3AssetUploadSigner(env: Env = process.env): SignAssetUpload {
  let client: S3Client | undefined;
  return async (key, contentType, sizeBytes, expiresInSec) => {
    const endpoint = env['SUPABASE_S3_ENDPOINT'];
    const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
    const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
    if (!endpoint || !accessKeyId || !secretAccessKey) throw problems.dependencyUnavailable();
    client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-central-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
    const command = new PutObjectCommand({ Bucket: 'content-assets', Key: key, ContentType: contentType, ContentLength: sizeBytes });
    return getSignedUrl(client, command, { expiresIn: expiresInSec, signableHeaders: new Set(['content-type', 'content-length']) });
  };
}
