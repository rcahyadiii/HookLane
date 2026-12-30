-- Dev-only roles. In production, create these with real secrets via your provider.
-- hooklane_app    : used by the API. Subject to row-level security.
-- hooklane_worker : used by the delivery worker. Bypasses RLS and only touches rows by id.
CREATE ROLE hooklane_app LOGIN PASSWORD 'hooklane_app';
CREATE ROLE hooklane_worker LOGIN BYPASSRLS PASSWORD 'hooklane_worker';
