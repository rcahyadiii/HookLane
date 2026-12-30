import { serve } from "@hono/node-server";
import { apiEnvSchema, createLogger, parseEnv } from "@hooklane/core";
import { createDb } from "@hooklane/db";
import { sql } from "drizzle-orm";
import { createApp } from "./app";

const env = parseEnv(apiEnvSchema);
const log = createLogger("api", env.LOG_LEVEL);
const { db, pool } = createDb(env.DATABASE_URL);

const app = createApp({
  checkDatabase: async () => {
    await db.execute(sql`select 1`);
  },
});

const server = serve({ fetch: app.fetch, port: env.API_PORT }, (info) => {
  log.info({ port: info.port }, "api listening");
});

async function shutdown(signal: string) {
  log.info({ signal }, "shutting down");
  server.close();
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
