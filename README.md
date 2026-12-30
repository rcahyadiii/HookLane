# Hooklane

Webhooks-as-a-service: send one event through the API, and Hooklane delivers it to your customers' endpoints. Deliveries are signed, retried with backoff, logged and replayable.

> **Status:** baseline `v0.1`. Architecture is approved and the implementation is starting at milestone M1.

- Architecture: [docs/architecture.md](docs/architecture.md)
- Decision records: [docs/adr](docs/adr)

## Planned layout

| Path | Purpose |
|---|---|
| `apps/web` | Next.js dashboard, marketing and docs |
| `apps/api` | Hono ingest and management API, Stripe webhook |
| `apps/worker` | pg-boss delivery consumers and maintenance jobs |
| `packages/core` | Domain logic, signing, SSRF guard, policies |
| `packages/db` | Drizzle schema, migrations, RLS |
| `packages/sdk-node` | `@hooklane/node` SDK |
| `infra` | Docker Compose, deploy config, k6 scripts |

## Milestones

M0 Baseline ✅ → M1 Foundation → M2 Auth and tenancy → M3 Ingest and delivery → M4 Dashboard → M5 Billing and quotas → M6 Hardening → M7 Ship
