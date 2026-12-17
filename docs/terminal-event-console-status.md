# iKey Terminal — implementation checkpoint

This branch is a development preview, NOT the full TERM-01–12 acceptance release.

Implemented: structured, bilingual live console; bounded memory ring, server-side role checks, SSE reconnect with fresh session check, explicit cursor gaps; semantic login, unlock request/queue/claim/report, Web Push send/result and wake action events; database adapter metadata; mobile stacked detail; filtered JSON export, local read-only commands and API/unlock monitor deep links. No request bodies, headers, tokens or SQL values are captured. Existing physical unlock logic is unchanged.

Remaining release gates: 30-day persisted event history and capacity assessment; complete cross-request correlation via durable command/event IDs, including LINE and all RPC paths; coverage audit; exact deep links for other management pages; adjustable splitter; request/response allowlisted fields; controlled API/SQL write engine with reauthentication, maintenance grants, immutable audit, transaction limits, preview and safe retry; incident workflow; browser mobile/desktop and performance tests; existing baseline regression failures. Do not merge or deploy this preview as a completed release. No production schema changes or real hardware tests.

## Persistence checkpoint
An opt-in 30-day history migration and server-side batch writer are included; not applied to production. RLS and explicit service-role-only grants; bounded queue and retry, health/drop indicators, time filters, keyset history pages, scheduled bounded prune and explicit correlation. Production capacity, outage durability, cleanup at actual volume and cross-instance replay remain release gates. The core database was observed at 15,029,939 bytes; Render request-count telemetry was unavailable, so do not promise a measured 30-day storage footprint.
