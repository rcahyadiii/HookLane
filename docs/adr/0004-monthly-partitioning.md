# ADR 0004: Monthly partitioning of `event` and `attempt`

- **Status:** Accepted
- **Context:** These tables grow fastest, and retention is time-based (30 or 90 days by plan).
- **Decision:** Declarative range partitioning by `created_at`, monthly. A nightly maintenance job creates upcoming partitions and drops expired ones.
- **Consequences:** Retention is a cheap `DROP`, not a huge `DELETE`. Primary keys include the partition key. Foreign keys into partitioned tables are enforced in the application where Postgres can't.
