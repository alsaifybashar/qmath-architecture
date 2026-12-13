# ADR-0046: `config.deployed` gets its own queue per module

- **Status:** Accepted (2026-12-13). Decided by the project owner *(PO)*.
- **Sources:** README §4.4, §4.5, §12.4; `contracts/events.md` §2, §3; `contracts/api.md` §2.6 (maintenance); ADR-0043.

## Context
- Each module keeps its own copy of its maintenance state, fed by `config.deployed` from admin. Modules never read `admin.maintenance` (README §4.5).
- `config.deployed` arrives on the module's `{module}_events` queue, mixed with its other events.
- A module in maintenance should not process events while it is being repaired. If its consumer stops reading `{module}_events`, it never sees the `config.deployed` that ends maintenance, so the module stays in maintenance forever.
- Reading a message without archiving it is no answer either. Every read counts, and after 5 reads the message moves to the dead-letter queue (events.md §2).

## Decision
- `config.deployed` is delivered to a separate queue per consuming module, `{module}_config`, with its own dead-letter queue `{module}_config_dlq`. It is no longer delivered to `{module}_events`.
- Each consumer run drains `{module}_config` first, whatever the module's state. It then reads `{module}_events` only when the module is not in maintenance. In maintenance it returns `503 MAINTENANCE` for the events part and leaves that queue untouched.
- `config.deployed` carries the full state (`modulesInMaintenance[]` is the whole set), so applying it is idempotent and a newer message supersedes an older one (version guard on `version`).
- Queue-age and dead-letter alerts cover the config queues like the events queues.

## Alternatives
- **Maintenance blocks only student routes.** Simplest, but a broken module keeps consuming events while it is being repaired. Rejected.
- **Read the shared queue in maintenance and put other messages back.** Each read counts toward the dead-letter limit, so it needs special rules that are easy to get wrong. Rejected.

## Consequences
- `platform.subscriptions` moves each `config.deployed` row to the module's `{module}_config` queue, and a migration creates the config queues and their dead-letter queues.
- The `@qmath/events` drain helper takes the queue name already; consumer routes call it twice. The maintenance gate sits between the two calls.
- Queue names now include `{module}_config` and `{module}_config_dlq` beside `{module}_events` and `{module}_events_dlq`.
- Events that wait during a long maintenance window raise the normal queue-age alert, which is expected.
