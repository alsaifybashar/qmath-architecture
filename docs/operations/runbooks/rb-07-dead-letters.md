# RB-07 Dead letters, replays and a waiting outbox

Its catalogue entry is in [README.md](README.md). How events travel: [events.md §2](../../architecture/contracts/events.md).

**Using the blocks.** Run them in the Supabase SQL editor of `qmath-prod` as the role `postgres`, one block at a time and with "No limit" set. Each block works alone and says in its first line whether it writes. A block that writes does all of its work or none, and a second run does no harm. Fill in every `FILL IN` at the top; a forgotten one stops the block. Only block 3 shows a result after it writes; check the others with the block named after them. No block shows a message body or a user ID; never paste them into an issue.

## Trigger

| Alert | What you see today | Start with |
|---|---|---|
| `dead-letter-depth` | Sentry message `RB-07: dead-letter queue not empty (dead-letter-depth, <module>)`, checked every 5 minutes | Block 1 |
| `outbox-lag` | Nothing is sent yet ([alerts.md §1.1](../alerts.md)). Every module misses effects: no email, no change on the dashboard | Block 7 |
| `stale-job` | Nothing is sent yet. The work of a scheduled job is missing | Block 8 |

A consumer bug is fixed, and it handled events wrongly: go to [Replay events](#replay-events).

## Dead letters

A message goes to the dead-letter queue when it has failed 5 times, or at once when it breaks the contract. Until somebody puts it back, its effect is missing: a grade, an email or a part of an erasure.

### Diagnosis

1. **Block 1, only reads.** List the dead-letter queues that are not empty. `oldest` is when the oldest message became a dead letter. After `deleted_after`, the next nightly purge deletes it.

   ```sql
   -- Block 1 (only reads): the dead-letter queues that are not empty
   select q.queue_name as dead_letter_queue, m.queue_length as messages, o.oldest,
          o.oldest + case when q.queue_name in ('notifications_email_dlq', 'notifications_feedback_dlq') then interval '30 days' else interval '14 days' end as deleted_after
     from pgmq.list_queues() q
    cross join lateral pgmq.metrics(q.queue_name) m
    cross join lateral (select now() - make_interval(secs => m.oldest_msg_age_sec) as oldest) o
    where q.queue_name like '%\_dlq' and m.queue_length > 0
    order by deleted_after;
   ```

2. **Block 2, only reads.** For each of these queues, list the types and the reasons.

   ```sql
   -- Block 2 (only reads): types and reasons of the dead letters
   select q.queue_name as dead_letter_queue, x.type, x.reason, x.reads, x.replay, x.messages, x.oldest, x.newest
     from pgmq.list_queues() q
    cross join lateral xmltable('/table/row' passing query_to_xml(format($q$
            select substring(coalesce(message ->> 'detail-type', message ->> 'detailType', message ->> 'kind') from '^[a-z.-]{1,60}$') as type,
                   headers ->> 'dlq-reason' as reason, headers ->> 'dlq-read-ct' as reads, headers ->> 'replay-name' as replay,
                   count(*) as messages, min(enqueued_at) as oldest, max(enqueued_at) as newest
              from pgmq.%I group by 1, 2, 3, 4$q$, 'q_' || q.queue_name), false, false, '')
          columns type text, reason text, reads int, replay text, messages bigint, oldest timestamptz, newest timestamptz) x
    where q.queue_name like '%\_dlq'
    order by q.queue_name, x.oldest;
   ```

   - `reads` has a number: each try failed. Find the error in step 3.
   - `reason` has a text (`invalid-detail`, `invalid-envelope`, `invalid-message`, `invalid-job`, `invalid-feedback`): the message breaks the contract. Compare the last releases of the producer and the consumer.
   - Both are empty (`content_publish` only): the publisher refused the version or could not read the message.
   - `replay` has a name: the message comes from a replay, so putting it back sends no email.

3. Find the error in the Vercel logs of `qmath-web-prod`, a few minutes before `oldest`. Search for the text in the table below with `"outcome":"failed"`; `errorName` is the error, and `detailType` is the type where there is one. These failures are not in Sentry.

| Queue | Read by, every 30 s | Log text | What happens to a message that you put back |
|---|---|---|---|
| `<module>_events` | consumer `<module>` | `consumer message` | It is handled as if it came now, with its emails, inbox messages and Stripe calls, however old it is. A message from a replay stays a replay. An event of an erased student is dropped |
| `tutor_events` | consumer `tutor` | `consumer message` | As above, but an old `user.suspended` or `user.reinstated` overrules a newer one. To repair that, wait until block 4 shows the queue empty. Then run block 5 from `profile` to `tutor_events`, with `from_time` 30 days ago, and `to_time` and `handled_before` now. It sends each student's last state again |
| `tutor_ai_grading` | consumer `tutor` | `consumer message` | The answer is graded by AI, which costs money. While the breaker is open it waits (RB-08) |
| `notifications_email` | consumer `notifications` | `email job` | **The email is really sent, however old it is.** Dropped only for an erased student, a kind of email that is turned off, a blocked address, or an erasure email that is no longer true |
| `notifications_feedback` | consumer `notifications` | `email feedback` | The address that bounced or complained is blocked. Right at any age |
| `exams_symbolic` | job `exams-symbolic` | `symbolic grade` | The answer is graded. One handed in more than 7 days ago stays `NOT_GRADED`; the message is dropped |
| `exams_ai_requests` | job `exams-ai-requests` | `ai grading request` | The answers of the attempt that still wait for AI are sent to grading |
| `billing_stripe` | job `billing-stripe` | `stripe event` | The event is read from Stripe again. One that was already processed changes nothing |
| `content_publish` | job `content-publish` | `publish job` (`errorCode`) | The version is published only if its publish job is still open. If it was refused or failed, publish it again in the CMS. `{"catalog": true}` only writes the search files and catalogues again: safe at any time ([after a rollback](#after-a-rollback-of-web)) |

4. **A lost inactivity warning.** In block 2, check `notifications_events_dlq` for the type `user.inactivity.warned`. The erasure of an inactive account starts about 30 days after the warning, so a lost warning lets it run unannounced. The purge deletes dead letters at `deleted_after` in block 1 (14 days), so put the message back with block 3 (`types` = `user.inactivity.warned`) before that time.

### Actions

1. **Fix the cause first,** and release the fix. A message that breaks the contract comes back to the dead-letter queue at its next read, within about a minute. Any other comes back after 5 more failures: in 5 to 10 minutes, or up to 25 for `tutor_ai_grading`.
2. If the fix takes longer than `deleted_after` in block 1, put the messages back before that time: those that fail again get a new time.
3. Read the last column of the table above, and decide whether the students should still get old emails. If not, leave the messages in `notifications_email_dlq`: the purge deletes them, and the alert stays until then. From `notifications_events_dlq`, put back the types that change stored data and the two that send an email the student needs, with `types` in block 3: `user.deleted, user.deletion.requested, user.deletion.cancelled, user.consent.changed, user.export.requested, config.deployed, user.inactivity.warned`. Put `user.inactivity.warned` back although it sends an email: without it the student is not told about the erasure.
4. **Block 3, writes.** Put the messages of one queue back, in their order. An export request older than 7 days is deleted: that export has failed, and the student can ask for a new one. The result shows how many messages were put back and deleted. A type in `types` that is not in the queue is skipped without an error, so compare the numbers with block 2.

   ```sql
   -- Block 3 (writes): put the messages of one dead-letter queue back, and delete its export requests older than 7 days
   do $$
   declare
     dead_letter_queue text := 'FILL IN';  -- from block 1, for example adaptive_events_dlq
     types             text := 'all';      -- or only some types from block 2, with commas: user.deleted, user.consent.changed
     queue text := regexp_replace(dead_letter_queue, '_dlq$', '');
     taken int; sent int;
   begin
     if dead_letter_queue = 'FILL IN' then
       raise exception 'RB-07: nothing was changed. Fill in the dead-letter queue at the top of the block.';
     end if;
     if queue = dead_letter_queue or (select count(*) from pgmq.list_queues() where queue_name in (queue, dead_letter_queue)) <> 2 then
       raise exception 'RB-07: nothing was changed. % is not a dead-letter queue. Take the name from block 1.', dead_letter_queue;
     end if;
     execute format($q$
       with back as (
         delete from pgmq.%I where $2 = 'all' or coalesce(message ->> 'detail-type', message ->> 'detailType', message ->> 'kind') = any (regexp_split_to_array(trim($2), '\s*,\s*'))
         returning msg_id, message, headers),
       sent as (
         select pgmq.send($1, message, headers - 'dlq-reason' - 'dlq-read-ct') as id from (select * from back order by msg_id) b
          where (message ->> 'detail-type' = 'user.export.requested' and message -> 'meta' ->> 'occurredAt' < $3) is not true)
       select (select count(*) from back), (select count(id) from sent)$q$, 'q_' || dead_letter_queue)
       into taken, sent using queue, types, to_char(now() at time zone 'UTC' - interval '7 days', 'YYYY-MM-DD"T"HH24:MI:SS');
     if taken = 0 then
       raise exception 'RB-07: nothing was changed. % has no message of the types "%". Take both from block 2.', dead_letter_queue, types;
     end if;
     perform set_config('rb07.result', format('%s put back, %s deleted', sent, taken - sent), true);
   end
   $$;
   select current_setting('rb07.result') as result;
   ```

5. **Block 4, only reads.** After a minute, list what waits in the queues. Good: the queue has no row, or `messages` goes down each time. If `reads` goes up, the messages fail again: go back to the logs.

   ```sql
   -- Block 4 (only reads): what waits in the queues
   select q.queue_name as queue, x.replay, x.messages, x.oldest, x.reads
     from pgmq.list_queues() q
    cross join lateral xmltable('/table/row' passing query_to_xml(format($q$
            select headers ->> 'replay-name' as replay, count(*) as messages, min(enqueued_at) as oldest, max(read_ct) as reads
              from pgmq.%I group by 1$q$, 'q_' || q.queue_name), false, false, '')
          columns replay text, messages bigint, oldest timestamptz, reads int) x
    where q.queue_name not like '%\_dlq'
    order by q.queue_name, x.replay;
   ```

   If the messages wait and `reads` stays 0, nobody reads the queue. Either the service behind it is down, and reading starts again when it answers (`exams_symbolic`: the grader; `exams_ai_requests`: Storage; `tutor_ai_grading`: Bedrock, RB-08). Or the module of the job is in maintenance (RB-02). If neither, run blocks 8 and 9.

6. After 10 minutes (25 for `tutor_ai_grading`), run block 1 again. Good: the queue is not in the list. The alert stops at the next check.

### After a rollback of web

A `{"catalog": true}` in `content_publish_dlq` has no `type` in block 2. An older version of web does not know it and moves it to the dead-letter queue at once. So after a rollback of web alone (RB-03), wait until web is on the new version again, then put it back with block 3 and `types` = `all`. Until then, links to books that an author changed can be missing for students; the next publish of a lesson, exercise or exam question by the new version also writes them.

## Replay events

A replay sends events from a module's outbox to a consumer again. The outbox keeps an event for 30 days after it was sent. Use it when the consumer handled events wrongly or lost them, and the fix is live. **For dead letters use block 3, not a replay.**

A replay changes only stored state: no email, no inbox message, no call to Stripe. (An event that the consumer writes because of it can send an email, for example an achievement.) So it does not repair these:

| Lost event | What a replay does | Do this instead |
|---|---|---|
| Any event to `tutor_ai_grading` | Marks the answer as handled without a grade. Block 5 refuses it | Block 3, while it is a dead letter |
| `user.deleted` to `billing_events` | Would report the erasure as done and delete the only link to the Stripe customer, who stays. Block 5 refuses it | [An erasure in billing](#an-erasure-in-billing) |
| `user.deletion.requested` to `billing_events` | Marks it as handled. The Stripe subscription goes on until the erasure runs | Only while the erasure is in its grace period or running: [cancel the subscription](#an-erasure-in-billing) that is older than the request, and no newer one |
| `user.export.requested` to any queue | Marks it as handled. No part is written, and the export fails after 7 days | After these 7 days the student can ask for a new export |

Before you start:

1. **The time** is when the event was written to the outbox, not when it was sent. After a delay, enter the time when the students did the work. Keep it short: a replay takes every event type that the producer sent to the queue in that time.
2. **Handled events.** A consumer skips an event that it handled in the last 7 days. **It handles an older one again, also without `handled_before`,** and `adaptive_events` and `analytics_events` then count it twice: replay to them only what they never handled. If it handled the events wrongly, set `handled_before` to the time when the fixed version went live: events in the replay that it handled before that are repeated.

   | Consumer and event | With `handled_before` |
   |---|---|
   | `adaptive_events`: `exercise.attempted`, `lesson.completed`; `analytics_events`: the statistics | Repeated, and **counted twice** unless the bug lost the effect |
   | `tutor_events`: `user.suspended`, `user.reinstated` | Repeated, but only the last one of each student |
   | Every queue: `content.published`, `subscription.changed`, `user.consent.changed`, `config.deployed` | **Repairs nothing:** the consumer ignores a version or time that it already has. Publish wrong content, such as an answer key, again in the CMS |
   | `exam.graded` in `adaptive_events`, points in `gamification_events`, study days in `planner_events`, `ai.grading.completed` in `exams_events` | **Repairs nothing** that is already stored. The data needs a fix in a migration |

3. An event that still waits in the queue or in its dead-letter queue is not replayed: the replay would take its place, and its email would be lost. Put dead letters back with block 3.
4. After a restore, do RB-05 first.

- **Block 5, writes.** Start the replay. Times are in UTC. It stops when the outbox has no such event for one of the queues.

  ```sql
  -- Block 5 (writes): start a replay
  do $$
  declare
    producer       text := 'FILL IN';    -- the module that sent the events, for example content
    queues         text := 'FILL IN';    -- the queues that get them, for example adaptive_events, exams_events
    from_time      text := 'FILL IN';    -- the first moment, for example 2027-01-05 08:00
    to_time        text := 'FILL IN';    -- the end, for example 2027-01-05 12:00
    replay_name    text := 'FILL IN';    -- a new name for this replay, for example incident-12
    handled_before text := '-infinity';  -- see point 2; '-infinity' repeats no handled event
    queue text;
  begin
    if 'FILL IN' in (producer, queues, from_time, to_time, replay_name) then
      raise exception 'RB-07: nothing was replayed. Fill in every value at the top of the block.';
    end if;
    perform set_config('timezone', 'UTC', true);
    if handled_before::timestamptz > now() then
      raise exception 'RB-07: nothing was replayed. handled_before is in the future.';
    end if;
    foreach queue in array regexp_split_to_array(trim(queues), '\s*,\s*') loop
      if queue = 'tutor_ai_grading' then
        raise exception 'RB-07: nothing was replayed. A replay to tutor_ai_grading loses the grades.';
      end if;
      if platform.replay_outbox(producer, array[queue], from_time::timestamptz, to_time::timestamptz, replay_name) = 0 then
        raise exception 'RB-07: nothing was replayed. The outbox of % has no event for % in this time.', producer, queue;
      end if;
      -- An event that already waits keeps its own message.
      execute format($q$
        delete from pgmq.%1$I r using (select msg_id, message, headers from pgmq.%1$I union all select 0, message, headers from pgmq.%2$I) w
         where r.headers ->> 'replay-name' = $1 and (w.msg_id < r.msg_id or w.headers ->> 'replay-name' is distinct from $1)
           and w.message -> 'meta' ->> 'eventId' = r.message -> 'meta' ->> 'eventId'$q$,
        'q_' || queue, 'q_' || queue || '_dlq') using replay_name;
      if queue = 'billing_events' and exists (
        select 1 from pgmq.q_billing_events where headers ->> 'replay-name' = replay_name and message ->> 'detail-type' = 'user.deleted') then
        raise exception 'RB-07: nothing was replayed. This time holds a user.deleted, and a replay would leave the customer in Stripe. Re-drive the erasure: POST /api/admin/v1/gdpr/requests/{requestId}/redrive, see "An erasure in billing", or choose a time without it.';
      end if;
      -- The tutor keeps the state that arrives last, so one that has been replaced stays out.
      if queue = 'tutor_events' then
        delete from pgmq.q_tutor_events r using profile.outbox n
         where r.headers ->> 'replay-name' = replay_name and r.message ->> 'detail-type' in ('user.suspended', 'user.reinstated')
           and n.detail_type in ('user.suspended', 'user.reinstated') and n.envelope -> 'data' ->> 'userId' = r.message -> 'data' ->> 'userId'
           and (n.envelope -> 'meta' ->> 'occurredAt')::timestamptz > (r.message -> 'meta' ->> 'occurredAt')::timestamptz;
      end if;
      execute format($q$
        delete from %I.processed_events p using pgmq.%I r
         where r.headers ->> 'replay-name' = $1 and p.event_id = r.message -> 'meta' ->> 'eventId' and p.processed_at < $2$q$,
        split_part(queue, '_', 1), 'q_' || queue) using replay_name, handled_before::timestamptz;
    end loop;
  end
  $$;
  ```

  Then run block 4 each minute. Good: the rows with the name in `replay` go. If they become dead letters, block 2 shows the name.

- **Block 6, writes.** Stop a replay: this deletes its messages that still wait or are dead letters. Block 5 with the same values starts it again and skips what was handled.

  ```sql
  -- Block 6 (writes): stop a replay
  do $$
  declare
    replay_name text := 'FILL IN';  -- as in block 4 or block 2
    queue text;
  begin
    if replay_name = 'FILL IN' then
      raise exception 'RB-07: nothing was changed. Fill in the name of the replay at the top of the block.';
    end if;
    for queue in select queue_name from pgmq.list_queues() loop
      execute format($q$delete from pgmq.%I where headers ->> 'replay-name' = $1$q$, 'q_' || queue) using replay_name;
    end loop;
  end
  $$;
  ```

  Check with block 4: the name is gone.

## A waiting outbox

The job `outbox-dispatch` takes new events from every outbox each 10 seconds. It sends all modules' events in one transaction, so one error stops them all.

- **Block 7, only reads.** List the outboxes with events that wait. Good: no rows, or rows a few seconds old.

  ```sql
  -- Block 7 (only reads): the outboxes with events that wait
  select e.module, x.events, x.oldest, now() - x.oldest as age
    from platform.event_modules e
   cross join lateral xmltable('/table/row' passing query_to_xml(format(
           'select count(*) as events, min(created_at) as oldest from %I.outbox where published_at is null having count(*) > 0', e.module), false, false, '')
         columns events bigint, oldest timestamptz) x
   order by x.oldest;
  ```

- **Actions:** run block 8 and read the row of `outbox-dispatch`: the error, or a `last_run` that is old. Fix the cause. Events that wait are never deleted, and the next run sends them: about 45 of each module per run, so 1,000 take about 4 minutes. Run block 7 again until it has no old rows.

## A job that did not run

- **Block 8, only reads.** List the `pg_cron` jobs with their last run, their last success and their last error, those with errors first. The log goes back 3 days. An error shows only its first line; the next can hold user IDs.

  ```sql
  -- Block 8 (only reads): the last runs of the pg_cron jobs
  select j.jobname, j.schedule, j.active, r.last_run, r.last_success, r.failed_runs, r.last_failure, r.last_error
    from cron.job j
    left join (
      select jobid, max(start_time) as last_run, max(start_time) filter (where status = 'succeeded') as last_success,
             count(*) filter (where status = 'failed') as failed_runs, max(start_time) filter (where status = 'failed') as last_failure,
             (array_agg(split_part(return_message, E'\n', 1) order by runid desc) filter (where status = 'failed'))[1] as last_error
        from cron.job_run_details group by jobid
    ) r using (jobid)
   order by coalesce(r.failed_runs, 0) desc, j.jobname;
  ```

  - `last_error` has a text and `last_failure` is later than `last_success`: the job fails in the database.
  - `active` is false: somebody switched the job off. `last_run` is old for every job: `pg_cron` has stopped. Check the Supabase status page, then restart the database in the project settings.
  - A job that calls the app (`platform.call_job`, and `consumer-drain`) counts as succeeded as soon as the request is queued. Run block 9 to see the answers.

- **Block 9, only reads.** Count the answers of the app to `pg_cron` in the last 6 hours, the newest first. It does not show which job got which.

  ```sql
  -- Block 9 (only reads): the answers of the app in the last 6 hours
  select status_code, split_part(error_msg, '.', 1) as error, count(*) as answers, min(created) as first, max(created) as last
    from net._http_response
   group by 1, 2
   order by last desc;
  ```

  - `200`: the app ran the job, or skipped it because its module is in maintenance.
  - `401`: the secret in the Vault (`qmath_consumer_secret`) is not `CONSUMER_SECRET` of `qmath-web-prod` (RB-04), or the live version does not know the job.
  - `503`: the consumer of the admin module waits, because admin is in maintenance (RB-02). If it is not, check the Vercel status page.
  - `500`: the job or consumer failed. Find it in Sentry, or in the Vercel logs under `/api/internal/`.
  - `Timeout of 5000 ms reached`: a consumer worked for longer than 5 seconds. This alone is no fault. If its queue does not go down in block 4, look in the Vercel logs under `/api/internal/consumers/`.
  - `504` or `Timeout of 60000 ms reached`: a job worked for longer than 60 seconds. Look in the Vercel logs under `/api/internal/jobs/`.
  - Any other `error`, or `404`: the address in the Vault (`qmath_app_base_url`) is wrong or the app is down.
  - No rows, or an old `last`: nothing is called. Check that both secrets are in the Vault ([platform-setup.md](../platform-setup.md)) and that block 8 shows recent runs.

- **Not in block 8:** `audit-export` and `cost-snapshot` run in Vercel (`qmath-admin-prod` → Cron Jobs), the off-site backup in GitHub Actions (`db-backup`).
- **Actions:** fix the cause. The job runs again at its next time in `schedule` (UTC). Good: `last_success` in block 8 is new, and block 9 shows a new `200`.

## Rollback

- **Block 3** cannot be undone. A message that fails again becomes a dead letter again, and an email that was sent stays sent.
- **Block 5:** stop the replay with block 6. What the consumer has handled stays.

## An erasure in billing

If the `user.deleted` is still in `billing_events_dlq`, use block 3: it deletes the Stripe customer. If it is lost, look at the erasure in the admin app under GDPR. The status decides first, because every unfinished module shows as pending, also after a cancellation:

- **Cancelled:** the student stays. Change nothing, here or in Stripe.
- **In the grace period:** `user.deleted` has not been sent yet, so it is not lost.
- **Billing pending** (erasing or stuck): re-drive it as admin-super with `POST /api/admin/v1/gdpr/requests/{requestId}/redrive`, or with the button **Re-send to failed modules**, which shows after 72 hours (Stuck). This is not a replay, so the Stripe customer goes too.
- **Billing done:** a re-drive no longer helps, and our row with the Stripe customer is gone. Stripe keeps the student's **User ID** (on the GDPR page) as `client_reference_id` of each Checkout session. Never search by email or name: the same person can have a new account.
  1. List the sessions with this ID, with the Stripe CLI and `jq`. The filter keeps other customers' emails and names off the screen.

     ```bash
     stripe checkout sessions list --live --limit 100 | jq --arg user '<User ID>' '{sessions: [.data[] | select(.client_reference_id == $user) | {id, customer, status, created: (.created | todate)}], has_more, last_id: .data[-1].id}'
     ```

  2. While `has_more` is `true`, run it again with `--starting-after <last_id>` after `--limit 100`, also when `sessions` is empty or you have already found one.
  3. Take `customer` from **every** session found, and skip the empty ones (`null`). There can be more than one customer. Delete each of them that Stripe still has.
  4. If no session has this ID, or `customer` is empty in all of them, change nothing and tell the DPO.
- **To cancel a subscription:** only when the status is grace period, erasing or stuck, **never when it is Cancelled**. Run `select stripe_customer_id, stripe_subscription_id, stripe_created_at from billing.subscriptions join billing.customers using (user_id) where user_id = '<User ID>' and status <> 'canceled'`. Cancel only one that was created before the request. If the date is empty, read it in Stripe.

## Escalation

- Owner → backup. A module whose events all fail is degraded: open an incident (PB-02, SEV2).
- **An erasure:** `user.deleted` or `gdpr.erasure.completed` in block 2 means that an erasure is not finished. Handle it first. The legal limit is 30 days after the student's request (**Requested** in the admin app under GDPR), whatever `deleted_after` says. Tell the DPO on day 20 at the latest if it is still open.
- Dead letters that the purge deleted: those of a `<module>_events` queue can be [replayed](#replay-events) until 30 days after they were first sent. For the other queues the message is lost.
