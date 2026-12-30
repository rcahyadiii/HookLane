import { Hono } from "hono";

export interface AppDeps {
  /** Resolves when the database is reachable, rejects otherwise. */
  checkDatabase: () => Promise<void>;
}

export function createApp(deps: AppDeps) {
  const app = new Hono();

  // Liveness: the process is up. Never touches dependencies.
  app.get("/healthz", (c) => c.json({ status: "ok" }));

  // Readiness: dependencies are reachable. Load balancers should use this one.
  app.get("/readyz", async (c) => {
    try {
      await deps.checkDatabase();
      return c.json({ status: "ready" });
    } catch {
      return c.json({ status: "unavailable", reason: "database" }, 503);
    }
  });

  return app;
}
