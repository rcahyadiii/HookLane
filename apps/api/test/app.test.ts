import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";

describe("health endpoints", () => {
  it("GET /healthz is ok without touching the database", async () => {
    const app = createApp({ checkDatabase: () => Promise.reject(new Error("down")) });
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("GET /readyz is 200 when the database is reachable", async () => {
    const app = createApp({ checkDatabase: () => Promise.resolve() });
    expect((await app.request("/readyz")).status).toBe(200);
  });

  it("GET /readyz is 503 when the database is down", async () => {
    const app = createApp({ checkDatabase: () => Promise.reject(new Error("down")) });
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "unavailable", reason: "database" });
  });
});
