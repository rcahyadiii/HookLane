# ADR 0002: Transactional outbox with at-least-once delivery

- **Status:** Accepted
- **Context:** An accepted event must never be lost, and exactly-once delivery over HTTP is impossible.
- **Decision:** In one DB transaction the API inserts the event, the delivery rows and the queue jobs, then returns `202`. Workers deliver at least once. Each delivery has a stable `webhook-id` so receivers can deduplicate. Ingestion is idempotent via a unique `(project_id, idempotency_key)`.
- **Consequences:** Receivers may see duplicates and must deduplicate. A crash after the receiver responds but before we record the attempt causes a retry, and this is documented.
