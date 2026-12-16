import { describe, expect, it } from 'vitest';
import { ProblemError } from '@qmath/server';
import { s3AssetUploadSigner } from './assets.js';

const env = {
  SUPABASE_S3_ENDPOINT: 'https://storage.example.test/storage/v1/s3',
  SUPABASE_S3_ACCESS_KEY_ID: 'id',
  SUPABASE_S3_SECRET_ACCESS_KEY: 'secret',
};

describe('s3AssetUploadSigner', () => {
  it('presigns a PUT to content-assets that expires and is bound to the content type and size', async () => {
    const url = new URL(await s3AssetUploadSigner(env)('cms/01JTESTASSET0000000000000A.png', 'image/png', 1234, 300));
    expect(url.origin + url.pathname).toBe('https://storage.example.test/storage/v1/s3/content-assets/cms/01JTESTASSET0000000000000A.png');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(expect.arrayContaining(['content-length', 'content-type', 'host']));
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('answers 503 when Storage is not configured', async () => {
    const error = await s3AssetUploadSigner({})('cms/x.png', 'image/png', 1, 300).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
