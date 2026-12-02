import { createHash } from 'node:crypto';
import {
  IdempotencyAlreadyInProgressError,
  IdempotencyConfig,
  IdempotencyItemAlreadyExistsError,
  IdempotencyValidationError,
  makeIdempotent,
} from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';
import type { BasePersistenceLayer } from '@aws-lambda-powertools/idempotency/persistence';
import type { Context } from 'aws-lambda';
import { rawBody } from './http.js';
import type { HttpEvent, HttpResult } from './http.js';
import { ULID_PATTERN } from './ulid.js';
import { problems } from './problem.js';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const DEFAULT_IDEMPOTENCY_TTL_SEC = 24 * 60 * 60;
/** Stripe operations keep keys for 30 days (api.md §2.5). */
export const STRIPE_IDEMPOTENCY_TTL_SEC = 30 * 24 * 60 * 60;

const MAX_KEY_LENGTH = 64;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads and validates `Idempotency-Key` (UUID or ULID, at most 64 chars). */
export function readIdempotencyKey(headers: Record<string, string>, required: boolean): string | undefined {
  const key = headers[IDEMPOTENCY_HEADER];
  if (key === undefined) {
    if (required) {
      throw problems.validationFailed([{ path: 'Idempotency-Key', message: 'Header is required on this route' }]);
    }
    return undefined;
  }
  if (key.length > MAX_KEY_LENGTH || !(UUID_PATTERN.test(key) || ULID_PATTERN.test(key))) {
    throw problems.validationFailed([{ path: 'Idempotency-Key', message: 'Must be a UUID or ULID of at most 64 characters' }]);
  }
  return key;
}

export function hashBody(event: HttpEvent): string {
  return createHash('sha256')
    .update(rawBody(event) ?? '')
    .digest('hex');
}

export interface IdempotencyStoreOptions {
  /** DynamoDB table owned by the calling module (partition key `id`, TTL attribute `expiration`). */
  tableName?: string;
  /** Overrides the DynamoDB layer, mainly for tests. Call `createIdempotencyRunner` once per layer and TTL. */
  persistenceStore?: BasePersistenceLayer;
  expiresAfterSeconds?: number;
}

export interface IdempotentCall {
  /** Caller-scoped identity so two users sending the same key never share a record. */
  scope: string;
  key: string;
  bodyHash: string;
  lambdaContext?: Context;
}

export type IdempotencyRunner = (call: IdempotentCall, fn: () => Promise<HttpResult>) => Promise<HttpResult>;

/**
 * Wraps a handler body with Powertools idempotency. A replay with the same key and body returns the stored result;
 * the same key with a different body is `409 IDEMPOTENCY_KEY_REUSED`; a concurrent duplicate is `409 CONFLICT`.
 */
export function createIdempotencyRunner(options: IdempotencyStoreOptions): IdempotencyRunner {
  const store =
    options.persistenceStore ??
    new DynamoDBPersistenceLayer({ tableName: requireTable(options.tableName) });
  const expiresAfterSeconds = options.expiresAfterSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SEC;

  return async (call, fn) => {
    const config = new IdempotencyConfig({
      eventKeyJmesPath: 'scopedKey',
      payloadValidationJmesPath: 'bodyHash',
      throwOnNoIdempotencyKey: true,
      expiresAfterSeconds,
      ...(call.lambdaContext ? { lambdaContext: call.lambdaContext } : {}),
    });
    const run = makeIdempotent(async (_payload: { scopedKey: string; bodyHash: string }) => (await fn()) as never, {
      persistenceStore: store,
      config,
    });
    try {
      return (await run({ scopedKey: `${call.scope}#${call.key}`, bodyHash: call.bodyHash })) as HttpResult;
    } catch (error) {
      if (error instanceof IdempotencyValidationError) throw problems.idempotencyKeyReused({ cause: error });
      if (error instanceof IdempotencyAlreadyInProgressError || error instanceof IdempotencyItemAlreadyExistsError) {
        throw problems.conflict({ detail: 'A request with this Idempotency-Key is already in progress', cause: error });
      }
      throw error;
    }
  };
}

function requireTable(tableName: string | undefined): string {
  if (!tableName) throw new Error('Idempotency requires a tableName or a persistenceStore');
  return tableName;
}
