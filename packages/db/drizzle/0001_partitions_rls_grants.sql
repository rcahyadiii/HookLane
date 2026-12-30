-- Custom migration: partition helpers (ADR 0004), row-level security (ADR 0003), role grants.

-- Roles. In dev they are created (with login) by infra/postgres/init-roles.sql.
-- Elsewhere this creates them without login so the grants below never fail; set passwords out of band.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hooklane_app') THEN
    CREATE ROLE hooklane_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'hooklane_worker') THEN
    CREATE ROLE hooklane_worker NOLOGIN BYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint

-- Monthly partitions for `event` and `attempt`, named <parent>_y<YYYY>m<MM>.
-- There is deliberately NO default partition: a missing partition must fail loudly rather than
-- silently block creating that month's partition later.
-- SECURITY DEFINER: the worker role does not own the tables but must be able to run maintenance.
CREATE OR REPLACE FUNCTION ensure_month_partition(parent regclass, month date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  start_d date := date_trunc('month', month)::date;
  end_d   date := (date_trunc('month', month) + interval '1 month')::date;
  parent_name text := (SELECT relname FROM pg_class WHERE oid = parent);
  part_name text := format('%s_y%sm%s', parent_name, to_char(start_d, 'YYYY'), to_char(start_d, 'MM'));
BEGIN
  IF parent_name NOT IN ('event', 'attempt') THEN
    RAISE EXCEPTION 'ensure_month_partition: % is not a managed partitioned table', parent_name;
  END IF;
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF %s FOR VALUES FROM (%L) TO (%L)',
    part_name, parent, start_d, end_d
  );
  RETURN part_name;
END
$$;
--> statement-breakpoint

-- Creates the current month plus `months_ahead` future months for both partitioned tables.
-- Run once here, then daily by the worker's maintenance job.
CREATE OR REPLACE FUNCTION ensure_upcoming_partitions(months_ahead int DEFAULT 3) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  i int;
BEGIN
  FOR i IN 0..months_ahead LOOP
    PERFORM ensure_month_partition('event'::regclass, (now() + make_interval(months => i))::date);
    PERFORM ensure_month_partition('attempt'::regclass, (now() + make_interval(months => i))::date);
  END LOOP;
END
$$;
--> statement-breakpoint

-- Drops one month partition. Used by the retention job for months beyond the longest plan retention.
CREATE OR REPLACE FUNCTION drop_month_partition(parent regclass, month date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parent_name text := (SELECT relname FROM pg_class WHERE oid = parent);
  d date := date_trunc('month', month)::date;
BEGIN
  IF parent_name NOT IN ('event', 'attempt') THEN
    RAISE EXCEPTION 'drop_month_partition: % is not a managed partitioned table', parent_name;
  END IF;
  EXECUTE format('DROP TABLE IF EXISTS %I', format('%s_y%sm%s', parent_name, to_char(d, 'YYYY'), to_char(d, 'MM')));
END
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION ensure_month_partition(regclass, date), ensure_upcoming_partitions(int), drop_month_partition(regclass, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ensure_month_partition(regclass, date), ensure_upcoming_partitions(int), drop_month_partition(regclass, date) TO hooklane_worker;
--> statement-breakpoint

SELECT ensure_upcoming_partitions(3);
--> statement-breakpoint

-- Row-level security: one policy per tenant table, keyed on `app.org_id`.
-- current_setting(..., true) is NULL when unset, so with no tenant context a query sees nothing
-- and every write is rejected. RLS is defence-in-depth behind application authorisation.

ALTER TABLE "organization" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "organization"
  USING ("id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "member" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "member"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "project" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "project"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "api_key" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "api_key"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "endpoint" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "endpoint"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "event" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "event"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "idempotency_key" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "idempotency_key"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "delivery" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "delivery"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "attempt" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "attempt"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "subscription" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "subscription"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "usage_counter" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "usage_counter"
  USING ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK ("org_id" = nullif(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint

-- Grants. Tables are owned by the migration user, so runtime roles need explicit access.
-- API-key lookup happens before the tenant is known; M2 adds a SECURITY DEFINER function for that
-- one query so the app role never needs to bypass RLS.
GRANT USAGE ON SCHEMA public TO hooklane_app, hooklane_worker;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hooklane_app, hooklane_worker;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hooklane_app, hooklane_worker;
