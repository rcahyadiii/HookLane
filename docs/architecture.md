# Hooklane — Architecture Baseline (v0.1, approved)

## 1. The idea

**Hooklane** is a _webhooks-as-a-service_ platform. SaaS companies send events to Hooklane with one API call. Hooklane delivers them reliably to their customers' endpoints: signed, retried with backoff, logged, and replayable. It's a lite version of Svix or Hookdeck.

**Why this is a good portfolio piece**

| Portfolio signal             | Where it shows up                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| Multi-tenancy and security   | Orgs, RBAC, Postgres row-level security, API keys, SSRF protection                  |
| Distributed-systems thinking | Transactional outbox, at-least-once delivery, idempotency, retries, circuit breaker |
| Real SaaS mechanics          | Stripe subscriptions, plan quotas, usage metering                                   |
| Product surface              | Dashboard with event log, delivery attempts, one-click replay, test-endpoint tool   |
| Engineering maturity         | ADRs, CI/CD, integration tests, load-test numbers, observability                    |

It's also small enough for one person to finish. There are 3 deployables and 1 database, with no Kubernetes and no Kafka.

**Personas**

- **Developer (customer)** integrates the API and manages endpoints and keys.
- **Org admin** manages the team and billing.
- **End receiver** is the customer's customer, who receives signed webhooks.

## 2. Scope

**MVP (in)**

1. Auth, organizations, members (roles: owner / admin / viewer).
2. Projects (environments) with API keys (hashed, prefix-displayed, revocable).
3. Endpoints: URL, event-type filter, signing secret (rotatable), enable/disable.
4. `POST /v1/events` ingestion with an idempotency key.
5. Delivery engine: HMAC-signed, timeout, exponential backoff with jitter, max 8 attempts, auto-disable after sustained failure.
6. Dashboard: event log, per-delivery attempt timeline, manual replay, bulk replay of failures.
7. Plans (Free / Pro) via Stripe test mode, with monthly event quota enforcement.
8. Public docs page and a TypeScript SDK (`@hooklane/node`) with signature verification helper.

**Out of scope for v1** (listed on the roadmap): transformations, fan-out to non-HTTP targets (SQS, Slack), a customer-facing embeddable portal, SSO/SAML, multi-region.

## 3. Tech stack

| Layer                  | Choice                                                                                                          | Rationale                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Language               | TypeScript everywhere                                                                                           | One language and shared types across the monorepo                       |
| Monorepo               | pnpm workspaces + Turborepo                                                                                     | Simple and fast                                                         |
| Dashboard              | Next.js (App Router) + Tailwind + shadcn/ui                                                                     | Standard, good-looking, fast to build                                   |
| Ingest and control API | Hono on Node                                                                                                    | Lightweight, typed, OpenAPI via zod-openapi                             |
| Worker                 | Node process with **pg-boss** (Postgres queue, `SKIP LOCKED`)                                                   | No Redis to operate, and the queue shares a transaction with the outbox |
| DB                     | PostgreSQL 16 + Drizzle ORM                                                                                     | Relational integrity, RLS, partitioning                                 |
| Auth                   | Better Auth (email/password + GitHub OAuth)                                                                     | Self-hosted, org plugin included                                        |
| Billing                | Stripe (test mode)                                                                                              | Real subscription and webhook flow                                      |
| Observability          | pino logs, OpenTelemetry traces, Prometheus `/metrics`                                                          | Shows ops maturity                                                      |
| Tests                  | Vitest against a real Postgres (Docker Compose locally, a service container in CI), Playwright (e2e), k6 (load) | Realistic testing                                                       |
| Local infra            | Docker Compose (Postgres, MailHog, a mock receiver)                                                             | One command to boot                                                     |
| CI/CD                  | GitHub Actions → deploy                                                                                         | Lint, typecheck, test, build, deploy                                    |
| Hosting                | Neon (DB) + Fly.io (api, worker) + Vercel (web)                                                                 | Free-tier friendly, live demo URL                                       |

## 4. System context

```mermaid
flowchart LR
  Dev["Customer backend"] -->|"POST /v1/events (API key)"| API
  Admin["Dashboard user"] --> WEB["Web (Next.js)"]
  WEB -->|"session"| API
  subgraph Hooklane
    API["API (Hono)"]
    WORKER["Delivery worker (pg-boss)"]
    DB[("PostgreSQL")]
    API --> DB
    WORKER --> DB
  end
  WORKER -->|"signed HTTPS POST"| RCV["End receiver endpoint"]
  API <-->|"webhooks"| STRIPE["Stripe"]
```

**Deployables:** `web` (UI), `api` (ingest + management API + Stripe webhook), `worker` (delivery, scheduling, maintenance jobs). The `api` and `worker` share the `core` package (domain logic, db schema).

## 5. Core flow: event ingestion → delivery

```mermaid
sequenceDiagram
  participant C as Customer backend
  participant A as API
  participant D as Postgres
  participant W as Worker
  participant R as Receiver
  C->>A: POST /v1/events {type, payload} + Idempotency-Key
  A->>A: auth key, rate limit, quota check, validate size (≤256KB)
  A->>D: BEGIN; insert event (unique on project+idempotency_key); insert delivery rows per matching endpoint; enqueue pg-boss jobs; COMMIT
  A-->>C: 202 {event_id}
  W->>D: fetch job (SKIP LOCKED)
  W->>R: POST payload + signature headers (timeout 10s)
  alt 2xx
    W->>D: attempt=success, delivery=delivered
  else failure
    W->>D: record attempt, schedule retry (backoff+jitter)
  end
```

**Key design decisions**

- **Transactional outbox.** The event, delivery rows and queue jobs commit atomically, so an accepted event is never lost. pg-boss lives in the same database, so there is no dual-write problem.
- **At-least-once delivery.** Receivers dedupe using the `webhook-id` header, which is the delivery's stable ID.
- **Signing** follows the Standard Webhooks spec: `webhook-id`, `webhook-timestamp`, `webhook-signature` (HMAC-SHA256 over `id.timestamp.body`). Rotating a secret keeps the old one valid for 24h.
- **Retry schedule:** 5s, 30s, 5m, 30m, 2h, 5h, 10h, 24h (±20% jitter). After that the delivery is `failed` and can be replayed manually.
- **Circuit breaker.** After 100 consecutive failures over 5 days, the endpoint is auto-disabled and the owner is emailed.
- **Per-endpoint concurrency cap** (default 5) so one slow receiver can't starve the worker pool.
- **SSRF protection.** Resolve DNS and block private, loopback, link-local and metadata IP ranges. Re-check at connect time, don't follow redirects, and allow HTTPS only in production.

## 6. Data model (simplified)

```mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBER : has
  ORGANIZATION ||--o{ PROJECT : owns
  ORGANIZATION ||--|| SUBSCRIPTION : has
  PROJECT ||--o{ API_KEY : has
  PROJECT ||--o{ ENDPOINT : has
  PROJECT ||--o{ EVENT : receives
  EVENT ||--o{ DELIVERY : fans_out_to
  ENDPOINT ||--o{ DELIVERY : targets
  DELIVERY ||--o{ ATTEMPT : has
  ORGANIZATION ||--o{ USAGE_COUNTER : meters
```

| Table             | Notable columns                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `organization`    | id, name, slug, plan                                                                                                      |
| `member`          | org_id, user_id, role                                                                                                     |
| `project`         | id, org_id, name, env (`test`/`live`)                                                                                     |
| `api_key`         | project_id, prefix, hash (SHA-256), last_used_at, revoked_at                                                              |
| `endpoint`        | project_id, url, event_types[], secret_current, secret_previous, secret_previous_expires_at, status, consecutive_failures |
| `event`           | id, org_id, project_id, type, payload (jsonb), created_at (**partitioned monthly**)                                       |
| `idempotency_key` | project_id, key, event_id, expires_at (24h TTL; see ADR 0007)                                                             |
| `delivery`        | id, event_id, endpoint_id, status (`pending`/`delivered`/`failed`), next_attempt_at, attempt_count                        |
| `attempt`         | delivery_id, started_at, duration_ms, response_status, response_body_snippet, error                                       |
| `usage_counter`   | org_id, period, events_count                                                                                              |
| `subscription`    | org_id, stripe_customer_id, stripe_sub_id, plan, status, period_end                                                       |

**Multi-tenancy:** every tenant table carries `org_id`. Postgres **RLS** policies use a per-request `SET LOCAL app.org_id`, as defence-in-depth behind application-level authorisation.

**Retention:** payloads and attempts are kept 30 days (Free) or 90 days (Pro). A nightly worker job drops partitions older than 90 days and batch-deletes Free-plan rows older than 30 days (ADR 0007).

## 7. API surface (v1)

- **Ingest (API key):** `POST /v1/events`, `GET /v1/events/:id`
- **Management (session):** CRUD for projects, endpoints and API keys. Also `POST /endpoints/:id/rotate-secret`, `POST /deliveries/:id/replay`, `POST /events/:id/replay`, `GET /events?cursor=…&type=…&status=…`
- **Billing:** `POST /billing/checkout`, `POST /billing/portal`, `POST /webhooks/stripe`
- **Ops:** `/healthz`, `/readyz`, `/metrics`
- OpenAPI spec is generated from zod schemas and published at `/docs`. Errors follow RFC 7807. Pagination is cursor-based.

## 8. Security

- API keys are shown once and stored as SHA-256 hashes. Keys are prefixed `hl_test_` / `hl_live_` so secret scanners catch leaks.
- Sessions use httpOnly, SameSite cookies. CSRF protection applies to the dashboard.
- RBAC enforced in a single policy module, covered by tests.
- Rate limiting is a token bucket per API key (Postgres-backed for MVP; Redis is a documented future option).
- Payload cap of 256 KB, strict zod validation, and secrets redacted from logs.
- The Stripe webhook verifies its signature and is idempotent.
- Dependency audit and secret scanning run in CI.

## 9. Non-functional targets

| Concern                | Target (single small instance)                                                  |
| ---------------------- | ------------------------------------------------------------------------------- |
| Ingest latency         | p95 < 100 ms                                                                    |
| Throughput             | ≥ 200 events/s ingest, ≥ 100 deliveries/s (proved with k6, published in README) |
| Durability             | No accepted event lost, even after a worker `kill -9` (chaos test)              |
| Availability           | 99.5% (demo-grade), with graceful shutdown                                      |
| First delivery attempt | < 2 s after ingest (p95)                                                        |

## 10. Repo layout

```
hooklane/
├─ apps/
│  ├─ web/            # Next.js dashboard + marketing + docs
│  ├─ api/            # Hono: ingest + management + stripe webhook
│  └─ worker/         # pg-boss consumers, scheduler, maintenance
├─ packages/
│  ├─ core/           # domain logic, policies, signing, ssrf guard
│  ├─ db/             # drizzle schema, migrations, RLS
│  ├─ sdk-node/       # @hooklane/node
│  └─ config/         # tsconfig, eslint
├─ docs/
│  ├─ architecture.md # this baseline
│  └─ adr/            # decision records
├─ infra/             # docker-compose, fly.toml, k6 scripts
└─ .github/workflows/
```

## 11. ADRs to record

1. Postgres-backed queue (pg-boss) vs Redis/BullMQ vs SQS (ADR 0001)
2. Transactional outbox with at-least-once semantics
3. RLS plus app-level authz for multi-tenancy
4. Monthly partitioning of `event`/`attempt`
5. Standard Webhooks signing scheme
6. Modular monorepo with 3 deployables vs microservices
7. Idempotency keys in their own table, and two-tier retention (found during M1; amends 2 and 4)

## 12. Milestones

| #     | Milestone           | Done when                                                                   |
| ----- | ------------------- | --------------------------------------------------------------------------- |
| M0 ✅ | **Baseline**        | Repo initialised, this doc and ADRs committed, tagged `baseline-v0.1`       |
| M1 ✅ | Foundation          | Monorepo, Docker Compose, DB schema and migrations, CI green                |
| M2    | Auth and tenancy    | Sign-up, orgs, projects, API keys, RLS tests                                |
| M3    | Ingest and delivery | Events flow end to end with signing, retries and idempotency                |
| M4    | Dashboard           | Event log, attempt timeline, replay                                         |
| M5    | Billing and quotas  | Stripe checkout, quota enforcement, usage page                              |
| M6    | Hardening           | SSRF guard, rate limits, metrics and traces, chaos and load tests           |
| M7    | Ship                | SDK, docs, live deploy, demo seed data, README with diagrams and benchmarks |

## 13. Risks

| Risk                                | Mitigation                                                               |
| ----------------------------------- | ------------------------------------------------------------------------ |
| Scope creep                         | Out-of-scope list is frozen for v1                                       |
| Queue throughput limits in Postgres | Measure early in M3, and document the Redis/SQS migration path in an ADR |
| Stripe adds time                    | Test mode only, with a minimal two-plan model                            |
| Free-tier hosting limits            | Seed-data demo mode and a cold-start note in the README                  |

## 14. How I'll treat "baseline"

I read "put it on the baseline" as a **version-controlled baseline**: once you approve, I'll initialise a git repo, commit this document as `docs/architecture.md` along with the ADRs and an empty monorepo skeleton, and tag it `baseline-v0.1`. All implementation will follow in milestone-sized commits after that tag.

## 15. Resolved decisions

1. **Idea:** Hooklane (webhooks-as-a-service), approved.
2. **Stack:** TypeScript, Next.js, Hono, Postgres, pg-boss, approved.
3. **Baseline:** git repo with this doc and the ADRs, tagged `baseline-v0.1`.
4. **Hosting:** Live deploy is deferred to M7. It will need Neon, Fly and Vercel accounts.
5. **Name:** Hooklane.
