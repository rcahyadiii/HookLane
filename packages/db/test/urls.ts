/**
 * Test database wiring. Defaults match infra/docker-compose.yml (host port 5433) and
 * infra/postgres/init-roles.sql, so `pnpm db:up` is all that is needed locally.
 */
const host = process.env.TEST_DB_HOST ?? "localhost:5433";
export const TEST_DB_NAME = "hooklane_test";

/** Superuser connection to the maintenance DB, used to create and drop the test DB. */
export const adminMaintenanceUrl = `postgres://hooklane:hooklane@${host}/postgres`;
/** Owner connection to the test DB (migrations, seeding). */
export const ownerUrl = `postgres://hooklane:hooklane@${host}/${TEST_DB_NAME}`;
/** Runtime roles, exactly as the apps connect. */
export const appUrl = `postgres://hooklane_app:hooklane_app@${host}/${TEST_DB_NAME}`;
export const workerUrl = `postgres://hooklane_worker:hooklane_worker@${host}/${TEST_DB_NAME}`;
