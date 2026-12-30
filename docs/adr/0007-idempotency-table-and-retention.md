# ADR 0007: Idempotency keys in a separate table; two-tier retention

- **Status:** Accepted (amends ADR 0002 and ADR 0004; found while writing the M1 schema)
- **Context:**
  1. ADR 0002 specified a unique `(project_id, idempotency_key)` on `event`. Postgres requires a unique index on a partitioned table to include the partition key (`created_at`), so uniqueness could not be enforced across months.
  2. ADR 0004 assumed retention is a partition `DROP`. Retention differs by plan (30 days Free, 90 days Pro), but partitions are monthly and shared by all tenants.
- **Decision:**
  1. A small, unpartitioned `idempotency_key` table with primary key `(project_id, key)` and a 24h `expires_at`. The ingest transaction inserts it with `ON CONFLICT DO NOTHING` and returns the original `event_id` on conflict. A maintenance job deletes expired rows.
  2. Partitions older than the longest retention (90 days) are dropped. Free-plan rows older than 30 days are removed by a batched `DELETE` job. Only the batch delete is plan-aware.
- **Consequences:** Idempotency is only guaranteed within 24h, which is standard practice (Stripe does the same). Free-plan retention costs a periodic batch delete, while the bulk of storage reclaim stays cheap.
