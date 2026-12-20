# iKey Terminal — implementation checkpoint

This branch is a development preview, NOT the full TERM-01–12 acceptance release.

Implemented: structured, bilingual live console; bounded memory ring, server-side role checks, SSE reconnect with fresh session check, explicit cursor gaps; semantic login, unlock request/queue/claim/report, Web Push send/result and wake action events; database adapter metadata; mobile stacked detail; filtered JSON export, local read-only commands and API/unlock monitor deep links. No request bodies, headers, tokens or SQL values are captured. Existing physical unlock logic is unchanged.

Remaining release gates: 30-day persisted event history and capacity assessment; complete cross-request correlation via durable command/event IDs, including LINE and all RPC paths; coverage audit; exact deep links for other management pages; adjustable splitter; request/response allowlisted fields; controlled API/SQL write engine with reauthentication, maintenance grants, immutable audit, transaction limits, preview and safe retry; incident workflow; browser mobile/desktop and performance tests; existing baseline regression failures. Do not merge or deploy this preview as a completed release. No production schema changes or real hardware tests.

## Persistence checkpoint
An opt-in 30-day history migration and server-side batch writer are included; not applied to production. RLS and explicit service-role-only grants; bounded queue and retry, health/drop indicators, time filters, keyset history pages, scheduled bounded prune and explicit correlation. Production capacity, outage durability, cleanup at actual volume and cross-instance replay remain release gates. The core database was observed at 15,029,939 bytes; Render request-count telemetry was unavailable, so do not promise a measured 30-day storage footprint.

## Command and incident checkpoint
The draft includes allowlisted GET/POST/PUT/PATCH/DELETE, simple aliases, SQL-shaped bounded reads and transactional incident state updates, preview/stale-state checks, same-session one-use plans, password reauthentication for high-risk mutations, scoped five-minute maintenance grants, formal audit, pause/cancel/stop/continue and uncertainty handling. No arbitrary SQL/HTTP or physical unlock commands, no password resets through terminal. Incident aggregation and lifecycle updates are included. Remaining: broader API coverage, actual loopback integration tests and load tests, SQL query capacity, exact other management deep links, incident recovery and optional push, full browser acceptance, four baseline regression failures. Never deploy the draft as a fully accepted release.

## Review correction
Fixed the migration dollar-quote/regex serialization defect found by the first incident SQL CI run, tightened mutation result confirmation and transaction rejection reporting, maintenance grant expiration, explicit history pages and post-interruption status checks; added actual local HTTP transport and high-risk authorization tests. Production remains unchanged.


## December 20 integration checkpoint
Merged the latest main into the candidate, retaining LINE group entertainment and private management separation, Web Push feedback priority, and device notification wakeups. Added opt-in group reminders with durable batch IDs, provider result telemetry, and a keyboard/pointer resize splitter. The first integration candidate passed the full 180-test suite and both isolated database schemas; the follow-up UI changes require a fresh CI run and actual browser acceptance. Production cron was verified active once per minute; production migrations have not been applied.
