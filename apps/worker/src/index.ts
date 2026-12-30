import { createLogger, parseEnv, workerEnvSchema } from "@hooklane/core";
import { createDb } from "@hooklane/db";
import { sql } from "drizzle-orm";

// M1 skeleton: proves the worker boots, connects with its own DB role and shuts down cleanly.
// The delivery consumers (pg-boss) arrive in M3.
const env = parseEnv(workerEnvSchema);
const log = createLogger("worker", env.LOG_LEVEL);
const { db, pool } = createDb(env.WORKER_DATABASE_URL, { max: 5 });

await db.execute(sql`select 1`);
log.info("worker started (no consumers registered yet)");

const keepAlive = setInterval(() => {}, 1 << 30);

async function shutdown(signal: string) {
  log.info({ signal }, "shutting down");
  clearInterval(keepAlive);
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
