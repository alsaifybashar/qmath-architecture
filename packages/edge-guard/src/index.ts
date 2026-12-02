export { ORIGIN_HEADER, matchesOriginSecret } from './compare.js';
export type { OriginSecrets } from './compare.js';
export {
  DEFAULT_REFRESH_COOLDOWN_MS,
  DEFAULT_SECRET_TTL_MS,
  MIN_SECRET_LENGTH,
  OriginSecretProvider,
} from './provider.js';
export type { FetchFn, OriginSecretProviderOptions } from './provider.js';
export { createEdgeGuard } from './guard.js';
export type { EdgeGuard, EdgeGuardOptions, RejectReason, SecretSource } from './guard.js';
