# ADM-05 notes: work outside the owned paths

1. **Package export.** `apps/web/app/api/internal/consumers/admin/consumer.ts` imports `createAdminConsumer` by a relative `dist` path, the same as `apps/admin/app/api/admin/_lib/wiring.ts`. It should switch to `@qmath/modules/admin/events` once `packages/modules/package.json` exports `./admin/events` (owned by MONO/PLT).
2. **No admin state from events.** Admin keeps no copy of `ai.spend.threshold.crossed`, `ai.circuit.changed` or `user.erasure.finalized`:
   - the health view reads breaker states through `HealthPorts.breakers`;
   - the cost view reads AI spend through `AiSpendPort`;
   - both ports are implemented by the tutor module;
   - the erasure tracker belongs to profile.

   The handlers emit operator signals as structured log lines with IDs and codes only, never a userId. Alerting on them (Sentry or log drains) is configured in PLT-07. If a later task wants a stored timeline, it needs a new admin SQL task, because ADM-01 owns the admin schema.
3. **Producer.** `config.deployed` is already produced through `admin.outbox` in the same transaction as the flag or maintenance change (`admin/domain/config.ts`, ADM-02). This task only consumes it.
