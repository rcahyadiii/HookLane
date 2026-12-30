import { sql } from "drizzle-orm";
import type { Database } from "./client";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Runs `fn` in a transaction scoped to one tenant. `set_config(..., true)` is transaction-local, so
 * the tenant can never leak to another request on the same pooled connection (ADR 0003).
 */
export async function withTenant<T>(
  db: Database,
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    return fn(tx);
  });
}
