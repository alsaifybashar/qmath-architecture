## FND-05 notes
- `@qmath/edge-guard` reads the origin secret through the Parameters and Secrets extension: `AWSCURRENT` and `AWSPREVIOUS` stages of the secret named in `QMATH_ORIGIN_SECRET_ID` (`edge/origin-verify`). Infra must attach the extension, grant `secretsmanager:GetSecretValue` on that secret, and set `SECRETS_MANAGER_TTL` low (about 60 s) so rotation does not outlast the in-process reload.
- Rotation must keep the old value as `AWSPREVIOUS` while CloudFront still sends it; the guard reloads at most once per 10 s on a mismatch.
- The ADR-0031 REQUEST authorizer Lambda can reuse `matchesOriginSecret` and `OriginSecretProvider` from `@qmath/edge-guard`.
- `@qmath/authz` requires `token_use=access`, `qm:uid` (ULID) and `qm:tenant`; the pre-token trigger must emit `qm:tenant` on access tokens (V2 access-token customisation). Admin actor id is the `username` claim, not `sub`.
