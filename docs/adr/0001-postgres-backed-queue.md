# ADR 0001: Postgres-backed queue (pg-boss)

- **Status:** Accepted
- **Context:** Deliveries need a durable queue with retries and scheduling. Options: Redis/BullMQ, SQS, pg-boss (Postgres `SKIP LOCKED`).
- **Decision:** Use pg-boss on the same Postgres instance.
- **Consequences:**
  - (+) No extra infrastructure. Jobs can be enqueued in the same transaction as the event and delivery rows.
  - (+) Easy local setup and testing with Testcontainers.
  - (−) Lower throughput ceiling than Redis or SQS. We will benchmark in M3 against the target of ≥100 deliveries/s.
  - **Exit path:** The queue is behind a `DeliveryQueue` interface in `packages/core`, so it can be swapped for Redis or SQS.
