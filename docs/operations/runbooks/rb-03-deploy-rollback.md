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
- **Before you roll back `qmath-web-prod`:** if the version you go back to is older than LRN-04d, first do [the step for random numbers](#before-a-rollback-to-a-version-before-lrn-04d). Its first lines show in seconds whether you need it.
- **Actions:**
  1. **Roll back each affected project** (`qmath-web-prod`, `qmath-admin-prod`, `qmath-grader-prod`; about 1 min). Either Vercel dashboard → project → Deployments → the previous production deployment → **Instant Rollback**, or `npx vercel rollback <deployment-url-or-id> --scope <team> --project <name>`. Instant rollback restores the previous deployment's own build and environment variables, it does not rebuild.
  2. **Freeze prod** (`DEPLOY_FREEZE=true`) so nothing promotes over the rollback. Vercel itself stops auto-assigning production domains while a rollback is active.
  3. **Migrations are left in place.** They are backward compatible by rule (expand → backfill → contract), so the old deployment runs on the new schema. If one is not, ship a forward fix migration through the normal pipeline. Never restore the database to undo a schema change (README §14.2). Only data damage goes to RB-01.
  4. Open the incident (PB-02) for SEV1 or SEV2. Record the break-glass reason (ADR-0048).
  5. Fix on `main`, then release the freeze and promote the fixed deployment: start a release (its promotion also clears the rollback state).
- **Rollback of the rollback:** **Promote** the newer deployment again in the Vercel dashboard.
- **After rolling forward again:** if the version that was live during the rollback does not mail about cancelled erasures (every version before LRN-31), do [the erasure step](#erasure-events-after-a-rollback-to-a-version-before-lrn-31) at once. If `qmath-admin-prod` was rolled back to a version older than LRN-05, do steps 2 to 4 of [the section on hints](#hints-after-a-rollback-of-the-admin-app-to-a-version-before-lrn-05).
- **After a rollback of `qmath-admin-prod`,** also an automatic one: if that version is older than LRN-05, do step 1 of [the section on hints](#hints-after-a-rollback-of-the-admin-app-to-a-version-before-lrn-05) at once.
- **Escalation:** owner → backup. Vercel support only if rollback itself fails.
- **Rehearsal:** quarterly (README §14.4). Roll back the dev project `qmath-web` first, check the smoke paths, promote forward again, and write down the minutes it took.

### Before a rollback to a version before LRN-04d

- **Trigger:** `qmath-web-prod` goes back to a version from before random numbers in exercises, or in exam questions too. Run the three lines below with the commit of the deployment you go back to (its `deploy` run). No output and no error means that the version does not have them.

  ```sh
  git grep -n "exercise.randomNumbers" <commit> -- apps/web/features/exercises/views.tsx
  git grep -n "fillQuestion(" <commit> -- packages/modules/src/exams/templates/params.ts
  git grep -n "EXERCISE_ROW" <commit> -- packages/modules/src/exams/repo/exams-repo.ts
  ```

  - **All three give output:** skip this step and roll back.
  - **The last two give output:** do steps 1, 2 and 5 for the rows with `exercise`. Skip steps 3 and 4: roll back after step 2.
  - **Only the second gives output:** do steps 1, 2, 3 and 5 for the rows with `exercise`.
  - **None gives output:** do every step, for all rows.

- **Why:** a version without random numbers in exercises shows such an exercise without its question, and refuses every answer. A version without them in exam questions shows `{{a}}` instead of a number, and grades every answer to such a question as wrong, also in an exam that started before the rollback.
- **Actions:** the queries only read, and show no personal data. Run each as it is in the Supabase SQL editor of `qmath-prod`.

1. List the live questions with random numbers.

   ~~~sql
   select i.id as item_id, i.item_type, '/content/items/' || i.id as admin_page, q.version, q.stem ->> 'en' as question
     from content.items i
     join content.questions q on q.question_id = coalesce(i.question_id, i.id) and q.version in (i.published_version_en, i.published_version_sv)
    where i.item_type in ('exercise', 'examQuestion') and i.unpublished_at is null and q.variables is not null
    order by i.item_type, i.id, q.version;
   ~~~

2. Unpublish each of them in the admin app: open its `admin_page` and press **Unpublish**. Keep the list for later. New exams stop using a question about a minute after that. An exam without enough other questions cannot be started until they are back. An unpublished exercise is gone from its lesson, and the students keep their results.
3. After two minutes, count the answers that still wait for a grade in exercises with random numbers, also answers from before the exercise got them.

   ~~~sql
   select count(*) as answers, min(x.created_at) as oldest
     from exams.exercise_attempts x
     join exams.question_bank b on b.item_id = x.exercise_id
    where x.status = 'GRADING_DEFERRED' and (x.draw is not null or b.variables is not null)
   having count(*) > 0;
   ~~~

   - **No rows:** go on. If the second line above gave output, roll back now.
   - **A row:** wait until the query gives no rows. A version before LRN-04c would compare these answers with the key that the exercise has now. That key has names instead of numbers, or belongs to another question, so right answers are marked as wrong. They wait for the SymPy grader: check `qmath-grader-prod`. If you cannot wait, repair forward instead.
4. Count the exams that still depend on the newer code: running, or handed in and not graded yet.

   ~~~sql
   select a.status, count(distinct a.attempt_id) as exams, max(a.deadline) as last_deadline
     from exams.attempts a
     join exams.attempt_items i on i.attempt_id = a.attempt_id
    where (a.status = 'ACTIVE' or i.status = 'PENDING_SYMBOLIC')
      and (exists (select 1 from content.questions q where q.question_id = i.question_id and q.version = i.question_version and q.variables is not null)
           or exists (select 1 from exams.question_bank b where b.question_id = i.question_id and b.variables is not null))
    group by a.status;
   ~~~

   - **No rows:** roll back now.
   - **Rows:** wait until the query gives no rows. That is a minute or two after `last_deadline`, at most 4 hours from now. A `SUBMITTED` row that stays longer waits for the SymPy grader: check `qmath-grader-prod`. If you cannot wait, repair forward instead: a rollback now marks right answers in these exams as wrong.
5. After the fix is live, publish the questions of step 1 again. For each: **Edit question**, save it unchanged (this makes a new version), then submit, approve and publish it.

- **Do not save a question with random numbers** in the admin app while `qmath-admin-prod` runs a version older than LRN-04b: the save drops the numbers. No output and no error from this line means that the version is older:

  ```sh
  git grep -n "readVariables(" <commit> -- apps/admin/features/cms/actions.ts
  ```

### Hints after a rollback of the admin app to a version before LRN-05

- **Trigger:** `qmath-admin-prod` was rolled back to a version from before the hints of a question. Run this line with the commit of the deployment that was live during the rollback (its `deploy` run), not of the fixed one. No output and no error means that the version does not have them, and that you need this section: step 1 right after the rollback, steps 2 to 4 once the fix is live.

  ```sh
  git grep -n "HINT_FIELDS" <commit> -- apps/admin/features/cms/actions.ts
  ```

- **Why:** in such a version, saving a question that has hints makes a new version without them, and nothing says so.

1. Tell the authors not to save a question that has hints until the fix is live, and not to attach one to a lesson: the new exercise gets no hints, and the query below does not find it.
2. After the fix is live, list the questions whose newest version has no hints while an earlier one has, with the newest hints of each. The query only reads, and shows no personal data. Run it in the Supabase SQL editor of `qmath-prod`.

   ~~~sql
   select distinct on (o.question_id) o.question_id, '/content/questions?edit=' || o.question_id as admin_page, o.version, n.created_at as last_saved_at,
          o.hints #>> '{0,sv}' as hint_1_sv, o.hints #>> '{0,en}' as hint_1_en,
          o.hints #>> '{1,sv}' as hint_2_sv, o.hints #>> '{1,en}' as hint_2_en,
          o.hints #>> '{2,sv}' as hint_3_sv, o.hints #>> '{2,en}' as hint_3_en
     from content.questions o
     join (select distinct on (question_id) question_id, created_at, hints from content.questions order by question_id, version desc) n on n.question_id = o.question_id
    where o.hints is not null and n.hints is null
    order by o.question_id, o.version desc;
   ~~~

3. Write the hints of each row in again: open its `admin_page`, copy each from its column, and save. The save only makes drafts, one for each "Review and publish" link on that page. Submit, approve and publish the one marked `exercise`, or students still get the exercise without hints. A draft marked `examQuestion` can be published too, but exams show no hints. Leave out a question whose author removed them on purpose: a `last_saved_at` from before the rollback is one, and ask the author about the others.
4. Ask the authors whether they attached a question with hints to a lesson during the rollback all the same. Save each such question unchanged, then submit, approve and publish its draft marked `exercise`, as in step 3: the new version brings the hints to the exercise.

### Erasure events after a rollback to a version before LRN-31

- **Trigger:** the app was rolled back to a version before LRN-31, and a newer version is live again. To check the version, take the commit of the deployment that was live during the rollback (its `deploy` run) and run the line below. No output and no error means that this step is needed. The database cannot tell: a rollback leaves the migration in place.

  ```sh
  git grep "'user.deletion.cancelled'" <commit> -- packages/modules/src/notifications/events/handlers.ts
  ```

- **Why:** those versions ignore a cancelled erasure in notifications, so a waiting email can still say that the account will be deleted, and nobody tells the student that it stays. The versions before LRN-25 can also leave the student's reminders paused.
- **Actions:** start as soon as the newer version is live, because a waiting email can go out at any time. Run each block as it is, in this order, in the Supabase SQL editor of `qmath-prod`, with "No limit" set. The blocks look at every erasure event that the outbox still has (30 days), so there is no time to fill in, and events that the faulty release left waiting are included.

1. List the students that support must write to. This only reads. Keep the result: after step 2 the list is empty. It has the students whose cancellation was ignored and who made no newer request.

   ```sql
   select distinct c.envelope -> 'data' ->> 'userId' as user_id
     from profile.outbox c
    where c.detail_type = 'user.deletion.cancelled' and c.published_at is not null
      and not exists (select 1 from notifications.erasure_events k
                       where k.user_id = c.envelope -> 'data' ->> 'userId' and k.erasure_request_id = c.envelope -> 'data' ->> 'erasureRequestId' and k.kind = 'cancelled')
      and not exists (select 1 from notifications.tombstones t where t.user_id = c.envelope -> 'data' ->> 'userId')
      and not exists (select 1 from (select message from pgmq.q_notifications_events union all select message from pgmq.q_notifications_events_dlq) w
                       where w.message -> 'meta' ->> 'eventId' = c.event_id)
      and not exists (select 1 from profile.outbox r
                       where r.detail_type = 'user.deletion.requested' and r.envelope -> 'data' ->> 'userId' = c.envelope -> 'data' ->> 'userId'
                         and r.envelope -> 'data' ->> 'erasureRequestId' <> c.envelope -> 'data' ->> 'erasureRequestId'
                         and (r.envelope -> 'meta' ->> 'occurredAt')::timestamptz >= (c.envelope -> 'meta' ->> 'occurredAt')::timestamptz);
   ```

2. Replay the erasure events to planner and notifications, in the order of their times. This writes, all or nothing. A consumer skips an event it handled in the last 7 days, so the block forgets the event first. A replay sends no email. An event that still waits is not replayed, because its email would be lost; if it is a dead letter, it goes back to its queue, after the replays.

   ```sql
   do $$
   declare
     m text;
     e record;
     waits boolean;
   begin
     foreach m in array array['planner', 'notifications'] loop
       for e in
         select event_id, envelope from profile.outbox
          where detail_type in ('user.deletion.requested', 'user.deletion.cancelled') and published_at is not null
          order by (envelope -> 'meta' ->> 'occurredAt')::timestamptz, created_at, event_id
       loop
         execute format($q$select exists (select 1 from (select message from pgmq.%I union all select message from pgmq.%I) w
                                           where w.message -> 'meta' ->> 'eventId' = $1)$q$, 'q_' || m || '_events', 'q_' || m || '_events_dlq')
           into waits using e.event_id;
         if not waits then
           execute format('delete from %I.processed_events where event_id = $1', m) using e.event_id;
           perform pgmq.send(m || '_events', e.envelope, '{"replay-name": "rb-03"}'::jsonb);
         end if;
       end loop;
       for e in execute format($q$delete from pgmq.%I where message ->> 'detail-type' in ('user.deletion.requested', 'user.deletion.cancelled')
                                  returning message, headers$q$, 'q_' || m || '_events_dlq')
       loop
         perform pgmq.send(m || '_events', e.message, coalesce(e.headers, '{}'::jsonb) - 'dlq-read-ct' - 'dlq-reason');
       end loop;
     end loop;
   end
   $$;
   ```

3. After a minute, list the erasure events that are not handled yet. This only reads. Go on when there are no rows. If rows stay for 10 minutes, find the error (RB-07, diagnosis), fix it and run step 2 again.

   ```sql
   select o.envelope -> 'data' ->> 'userId' as user_id, o.event_id, o.detail_type
     from profile.outbox o
    where o.detail_type in ('user.deletion.requested', 'user.deletion.cancelled') and o.published_at is not null
      and not exists (select 1 from notifications.tombstones t where t.user_id = o.envelope -> 'data' ->> 'userId')
      and (not exists (select 1 from notifications.erasure_events k
                        where k.user_id = o.envelope -> 'data' ->> 'userId' and k.erasure_request_id = o.envelope -> 'data' ->> 'erasureRequestId'
                          and 'user.deletion.' || k.kind = o.detail_type)
           or exists (select 1 from (select message from pgmq.q_planner_events union all select message from pgmq.q_planner_events_dlq
                                     union all select message from pgmq.q_notifications_events union all select message from pgmq.q_notifications_events_dlq) w
                       where w.message -> 'meta' ->> 'eventId' = o.event_id))
    order by (o.envelope -> 'meta' ->> 'occurredAt')::timestamptz, o.event_id;
   ```

4. Put the erasure emails that are dead letters back, and no other email. The result has one row per email. The sender drops an email that is no longer true.

   ```sql
   with back as (
     delete from pgmq.q_notifications_email_dlq where message ->> 'detailType' in ('user.deletion.requested', 'user.deletion.cancelled') returning message
   )
   select pgmq.send('notifications_email', message) as email from back;
   ```

5. Support writes to the students of step 1 that the erasure is cancelled and the account stays. Before each message, support checks in the admin app that the student has no open erasure now.

- **Rollback:** none; consumers are idempotent. To stop a replay, run the block below, and run step 2 again when the cause is fixed: half a replay can leave reminders paused.

  ```sql
  with a as (delete from pgmq.q_planner_events where headers ->> 'replay-name' = 'rb-03' returning 1),
       b as (delete from pgmq.q_notifications_events where headers ->> 'replay-name' = 'rb-03' returning 1)
  select (select count(*) from a) + (select count(*) from b) as stopped;
  ```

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
