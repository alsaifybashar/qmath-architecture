# RB-03 Deploy and Vercel instant rollback

Break-glass runbook (README §14.3). Its catalogue entry is in [README.md](README.md). Workflow: [`.github/workflows/deploy.yml`](../../../.github/workflows/deploy.yml) (README §14.1, §14.2, ADR-0043, ADR-0040).

## How a deploy works

Every push to `main` runs `deploy.yml`:

1. **dev:** link `qmath-dev`, check pending migrations for the `destructive-migration` label, `supabase db push`, wait until the Vercel deployment of the commit is `READY` (web and admin), then run the read-only smoke checks.
2. **prod:** never on a push. It is a manual release (ADR-0052), see below.

**Release to production.** Actions → `deploy` → **Run workflow** on `main`, with `release to prod` typed into `confirm_prod`. Or: `gh workflow run deploy.yml --ref main -f confirm_prod='release to prod'`. With the field empty the run is dev only; any other text fails the run.

1. The gate job fails when `DEPLOY_FREEZE` is `true` or `PROD_DEPLOY_ENABLED` is not `true`; then only dev runs.
2. The dev job above runs for the commit. If it fails, prod is not touched.
3. The prod job re-checks the freeze flag and that the commit is still the head of `main`, then in this order:
   1. `supabase db push` to `qmath-prod`;
   2. a production build of the commit in `qmath-grader-prod`, `qmath-web-prod` and `qmath-admin-prod` (these projects have no Git connection, so only this step builds them);
   3. `vercel promote` of the three builds;
   4. read-only smoke checks on `PROD_WEB_URL` (the admin app is checked by hand: launch checklist row 1.8).
4. If a step fails after the promotion started, the workflow runs `vercel rollback` to the production deployment that was live before (step 1 of the actions below). The migration stays.

Migrations run before the app that needs them and follow expand → backfill → contract, so the previous app version works on the new schema. That is why a rollback never touches the database.

**Destructive migrations.** A pending migration that contains `DROP`, `TRUNCATE` or a column type change fails both the dev and the prod job unless the pull request that added it carries the label `destructive-migration` (the maintainer explicitly approves it, README §14.2, ADR-0048). Comments and `GRANT`/`REVOKE` lines are ignored. Contract steps (dropping the old column) come in a later release than the code that stopped using it.

**Superseded and failed runs.** A release fails with "superseded" when a newer commit reaches `main` before its prod job starts. **Re-run jobs** never runs prod. In both cases start a new release.

## Deploy freeze

Prod deploys are frozen during exam-deadline clusters (PB-01) and declared incidents (PB-02).

- Freeze: set the repository variable `DEPLOY_FREEZE` to `true` (Settings → Secrets and variables → Actions → Variables). Dev keeps deploying. A release whose prod job has not started yet fails.
- Release: set it to `false` or delete it, then start a release if one is due.
- A hotfix during a freeze needs the owner to lift the flag. The change of the variable is the audit record; add it to the incident log.

## RB-03 Vercel instant rollback

- **Trigger:** error-rate spike in Sentry after a deploy; the deploy workflow's smoke test failed or its automatic rollback failed; a broken user journey reported.
- **Diagnosis:** compare the current production deployment with the previous one (Vercel → project → Deployments, Sentry release tag). Look at the `deploy` run for the commit: did a migration ship with it? Did it roll back already?
- **Actions:**
  1. **Roll back each affected project** (`qmath-web-prod`, `qmath-admin-prod`, `qmath-grader-prod`; about 1 min). Either Vercel dashboard → project → Deployments → the previous production deployment → **Instant Rollback**, or `npx vercel rollback <deployment-url-or-id> --scope <team> --project <name>`. Instant rollback restores the previous deployment's own build and environment variables, it does not rebuild.
  2. **Freeze prod** (`DEPLOY_FREEZE=true`) so nothing promotes over the rollback. Vercel itself stops auto-assigning production domains while a rollback is active.
  3. **Migrations are left in place.** They are backward compatible by rule (expand → backfill → contract), so the old deployment runs on the new schema. If one is not, ship a forward fix migration through the normal pipeline. Never restore the database to undo a schema change (README §14.2). Only data damage goes to RB-01.
  4. Open the incident (PB-02) for SEV1 or SEV2. Record the break-glass reason (ADR-0048).
  5. Fix on `main`, then release the freeze and promote the fixed deployment: start a release (its promotion also clears the rollback state).
- **Rollback of the rollback:** **Promote** the newer deployment again in the Vercel dashboard.
- **After rolling forward again:** if the version that was live during the rollback does not mail about cancelled erasures (every version before LRN-31), do [the erasure step](#erasure-events-after-a-rollback-to-a-version-before-lrn-31) at once.
- **Escalation:** owner → backup. Vercel support only if rollback itself fails.
- **Rehearsal:** quarterly (README §14.4). Roll back the dev project `qmath-web` first, check the smoke paths, promote forward again, and write down the minutes it took.

### Erasure events after a rollback to a version before LRN-31

- **Trigger:** the app was rolled back to a version before LRN-31, and a newer version is live again. To check the version, take the commit of the deployment that was live during the rollback (its `deploy` run) and run the line below. No output means that this step is needed. The database cannot tell: a rollback leaves the migration in place.

  ```sh
  git grep "'user.deletion.cancelled'" <commit> -- packages/modules/src/notifications/events/handlers.ts
  ```

- **Why:** those versions ignore a cancelled erasure in notifications. The student gets no email about it, and an email that says the account will be deleted can still go out. The versions before LRN-25 can also leave the student's reminders paused.
- **Actions:** do this as soon as the newer version is live, because an email that waits can go out at any time. Run the SQL in the Supabase SQL editor of `qmath-prod`.

1. List the erasure events of the students who had one in that time. This only reads, and returns IDs, event types, times and whether notifications has still to handle the event. Replace the two times: the start is 15 minutes before the rollback, the end is when the newer version was live again. For each student it lists every erasure event that the outbox still has (30 days), in the order of the event times. No rows: stop here.

   ```sql
   select o.envelope -> 'data' ->> 'userId' as user_id, o.event_id, o.detail_type, o.envelope -> 'meta' ->> 'occurredAt' as occurred_at,
          exists (select 1 from pgmq.q_notifications_events q where q.message -> 'meta' ->> 'eventId' = o.event_id)
            or exists (select 1 from pgmq.q_notifications_events_dlq d where d.message -> 'meta' ->> 'eventId' = o.event_id) as still_waits
     from profile.outbox o
    where o.detail_type in ('user.deletion.requested', 'user.deletion.cancelled') and o.published_at is not null
      and o.envelope -> 'data' ->> 'userId' in (
        select w.envelope -> 'data' ->> 'userId' from profile.outbox w
         where w.detail_type in ('user.deletion.requested', 'user.deletion.cancelled')
           and w.created_at >= '2000-01-01T00:00:00Z' and w.created_at < '2000-01-02T00:00:00Z')
    order by (o.envelope -> 'meta' ->> 'occurredAt')::timestamptz, o.created_at, o.event_id;
   ```

2. Replay them. This writes. Put all listed `event_id` values in place of `EVENT_IDS`, separated by commas, spaces or line breaks. The block queues every event in the order of the event times, or it fails, names the IDs it does not know and changes nothing. A consumer skips an event it handled in the last 7 days, so the block forgets these IDs first. The events carry `replay-name`: the state is put right and no email is sent. Notifications gets no replay of an event that still waits there, because the original would then count as a duplicate and its email would be lost.

   ```sql
   do $$
   declare
     ids text[] := array(select id from regexp_split_to_table('EVENT_IDS', '[\s,]+') as id where id <> '');
     unknown text[];
     e record;
   begin
     unknown := array(
       select id from unnest(ids) as id
        where not exists (select 1 from profile.outbox o where o.event_id = id and o.published_at is not null
                             and o.detail_type in ('user.deletion.requested', 'user.deletion.cancelled')));
     if cardinality(ids) = 0 or cardinality(unknown) > 0 then
       raise exception 'nothing replayed: % IDs given, unknown: %', cardinality(ids), unknown;
     end if;
     for e in
       select o.event_id, o.envelope from profile.outbox o where o.event_id = any (ids)
        order by (o.envelope -> 'meta' ->> 'occurredAt')::timestamptz, o.created_at, o.event_id
     loop
       delete from planner.processed_events where event_id = e.event_id;
       perform pgmq.send('planner_events', e.envelope, '{"replay-name": "rb-03"}'::jsonb);
       if not exists (select 1 from pgmq.q_notifications_events q where q.message -> 'meta' ->> 'eventId' = e.event_id)
          and not exists (select 1 from pgmq.q_notifications_events_dlq d where d.message -> 'meta' ->> 'eventId' = e.event_id) then
         delete from notifications.processed_events where event_id = e.event_id;
         perform pgmq.send('notifications_events', e.envelope, '{"replay-name": "rb-03"}'::jsonb);
       end if;
     end loop;
   end
   $$;
   ```

3. After a minute, check that no new dead letters appeared. Then, and not before, re-drive `notifications_events_dlq` and `notifications_email_dlq` (RB-07): an event or a cancellation email that waited there is mailed now, and the replayed state stops it if it is no longer true.
4. Tell the students through support that their erasure was cancelled and the account stays: those in the list of step 1 with a `user.deletion.cancelled` from that time whose `still_waits` is false. They got no email about it.

- **Rollback:** none; consumers are idempotent. Stop the replay by deleting its remaining messages (header `replay-name` = `rb-03`) from the two queues.

## Configuration

A human sets these once (CLAUDE.md §2.11; see also [platform-setup.md](../platform-setup.md)). Never commit values.

| Where | Kind | Name | Meaning |
|---|---|---|---|
| Repository | Variable | `DEPLOY_FREEZE` | `true` blocks prod |
| Repository | Variable | `PROD_DEPLOY_ENABLED` | `true` once `qmath-prod` exists; until then a release fails at the gate |
| Repository | Variable | `VERCEL_DEV_TARGET` | Vercel environment of the dev deployment. Default `production`, which is right: Production of the dev projects is dev (ADR-0052) |
| Repository | Variable | `SMOKE_WEB_PATHS`, `SMOKE_ADMIN_PATHS` | Optional, space separated, default `/en` and `/`. Add `/api/<module>/v1/health` paths as modules ship. A response of 200–399 passes |
| `dev` and `prod` environments | Variables | `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID_WEB`, `VERCEL_PROJECT_ID_ADMIN` | Project refs and IDs. `prod` has the `qmath-prod` ref and the IDs of the `-prod` projects |
| `dev` and `prod` environments | Secrets | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `VERCEL_TOKEN` | `SUPABASE_DB_PASSWORD` is per project |
| `dev` and `prod` environments | Secret | `VERCEL_AUTOMATION_BYPASS_SECRET` | Optional. Sent as `x-vercel-protection-bypass` when Deployment Protection is on |
| `prod` environment | Variables | `VERCEL_PROJECT_ID_GRADER` | ID of `qmath-grader-prod` |
| `prod` environment | Variables | `PROD_WEB_URL`, `SMOKE_LESSON_PATH` | Production origin of `qmath-web-prod`, and the path of a published free lesson, for the smoke checks |
| GitHub environment `prod` | Protection | | Deployment branches `main` only. No reviewer: GitHub has none for this private repository (ADR-0052) |
| Vercel `-prod` projects | Setting | No Git connection; Production environment → **Auto-assign Custom Production Domains** off | Nothing builds on a push, and a build stays staged until it is promoted |
