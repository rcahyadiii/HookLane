import pg from "pg";
import { runMigrations } from "../src/migrate";
import { adminMaintenanceUrl, ownerUrl, TEST_DB_NAME } from "./urls";

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminMaintenanceUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function setup() {
  await withAdmin(async (c) => {
    await c.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE)`);
    await c.query(`CREATE DATABASE ${TEST_DB_NAME}`);
  });
  await runMigrations(ownerUrl);
}

export async function teardown() {
  await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE)`));
}
