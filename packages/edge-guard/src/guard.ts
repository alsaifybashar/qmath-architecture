import { lowerCaseHeaders, problems } from '@qmath/shared-lambda';
import type { HttpEvent, ProblemError } from '@qmath/shared-lambda';
import { ORIGIN_HEADER, matchesOriginSecret } from './compare.js';
import type { OriginSecrets } from './compare.js';
import { OriginSecretProvider } from './provider.js';

export type RejectReason = 'missing' | 'mismatch';

export interface SecretSource {
  get(): Promise<OriginSecrets>;
  refreshIfStale(): Promise<OriginSecrets>;
}

export interface EdgeGuardOptions {
  /** Defaults to an `OriginSecretProvider` reading `QMATH_ORIGIN_SECRET_ID` through the Lambda extension. */
  secrets?: SecretSource;
  /** Hook for the `OriginSecretRejected` metric (alarm: origin-secret rejects > 50/h). Never receives the header value. */
  onReject?: (reason: RejectReason) => void;
  /** Called when the secrets cannot be loaded; the request is refused with 503 either way. */
  onError?: (error: unknown) => void;
}

export interface EdgeGuard {
  /** Resolves when the request carries the current or previous origin secret; otherwise throws the problem to return. */
  assertOrigin(source: HttpEvent | Record<string, string | undefined> | null | undefined): Promise<void>;
}

function headersOf(source: Parameters<EdgeGuard['assertOrigin']>[0]): Record<string, string> {
  if (source === null || source === undefined) return {};
  if ('headers' in source && typeof source.headers === 'object') return lowerCaseHeaders(source.headers);
  return lowerCaseHeaders(source as Record<string, string | undefined>);
}

/**
 * Second layer behind the API Gateway origin authorizer (ADR-0003, ADR-0031): `403 ORIGIN_FORBIDDEN` unless the request
 * carries the `x-qmath-origin` secret. A mismatch triggers one rate-limited reload, so a rotation does not cause a
 * window of 403s while a flood of wrong values cannot cause a reload storm.
 */
export function createEdgeGuard(options: EdgeGuardOptions = {}): EdgeGuard {
  const secrets: SecretSource = options.secrets ?? new OriginSecretProvider();

  function reject(reason: RejectReason): ProblemError {
    options.onReject?.(reason);
    return problems.originForbidden();
  }

  return {
    async assertOrigin(source) {
      const presented = headersOf(source)[ORIGIN_HEADER];
      if (presented === undefined || presented === '') throw reject('missing');
      try {
        if (matchesOriginSecret(presented, await secrets.get())) return;
        if (matchesOriginSecret(presented, await secrets.refreshIfStale())) return;
      } catch (error) {
        options.onError?.(error);
        throw problems.dependencyUnavailable();
      }
      throw reject('mismatch');
    },
  };
}
