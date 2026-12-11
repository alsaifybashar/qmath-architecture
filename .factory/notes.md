
## CNT-02 (content routes)

- `@qmath/modules` exports nothing from `content/` and its package.json has no `./content` export, so
  `apps/web/app/api/content/api.ts` imports `packages/modules/dist/content/index.js` by relative path. `apps/web`
  declares `@qmath/modules` as a dependency only so turbo builds it first. Fix: add `export * from './content/index.js'`
  (or a `./content` subpath export) and switch the import.
- `@qmath/server` has no `./next` export, so `route()` is imported from `packages/server/dist/next/index.js`, as
  `apps/web/middleware.ts` already does.
- New environment variables for the web project: `CONTENT_DATABASE_URL` (already implied by `createModuleDb`) and
  `CONTENT_ENTITLEMENT_KEYS` (comma-separated HMAC keys, newest first, each at least 32 characters; used for the
  `__Host-qm_ent` cookie). The edge middleware that checks the cookie for `/content/v1/premium/*` must verify with the
  same keys (`verifyEntitlement` in the content module).
- `content.courses` has no title column. The catalogue and outline use the course slug as the title (marked as a
  shortcut in `domain/catalog.ts`). Add `title jsonb` in a content migration, then map it in `repo/content-repo.ts`.
- Chapters are derived from `body.chapter.{id,title}` of each lesson version; lessons without one fall into a single
  chapter keyed by the course id. Confirm this convention with the content schema owner.
- `lesson.completed` is written on the first completion only. It relies on the `progress_guard` trigger setting
  `first_completed_at = now()` on the first transition to `completed`.
