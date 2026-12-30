# ADR 0003: Multi-tenancy with `org_id` and Postgres RLS

- **Status:** Accepted
- **Context:** Tenants must be isolated. Schema-per-tenant and DB-per-tenant are costly to operate at this scale.
- **Decision:** A shared schema with `org_id` on every tenant table. RLS policies key off `SET LOCAL app.org_id` per transaction. Application-level authorisation (a single policy module) remains the primary check, and RLS is defence-in-depth.
- **Consequences:** Every request path must set the tenant context. We add tests that attempt cross-tenant reads and writes. The worker uses a role that can bypass RLS but only touches rows by delivery ID.
