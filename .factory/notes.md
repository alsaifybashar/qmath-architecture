# CNT-01 notes

- The `content_publish` and `content_publish_dlq` pgmq queues (events.md §5) are not created here: `supabase/tests/events/events.test.sql` asserts exactly 24 queues, and a new migration outside my paths would be needed to grant the module role on them. A platform task should add them together with the test update.
- Student RLS on `content.progress` / `content.entitlements` is for role `qm_content` and matches `auth.jwt() ->> 'qm:uid'` (the app sets `request.jwt.claims` per request). Consumers, the publisher and erasure must run with `set_config('qm.actor', 'system', true)` in their transaction; without it they see no student rows.
- Fixture IDs in pgTAP use valid Crockford ULIDs (`01J7E57...`); the `content` ID checks reject `I`, `L`, `O`, `U`.
