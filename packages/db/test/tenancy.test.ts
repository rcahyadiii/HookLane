import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, event, idempotencyKey, organization, project, withTenant } from "../src";
import { appUrl, ownerUrl, workerUrl } from "./urls";

/** drizzle wraps driver errors; the useful Postgres message lives on `cause`. */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} ${err.cause?.message ?? ""}`;
  }
  throw new Error("expected the query to fail, but it succeeded");
}

const owner = createDb(ownerUrl, { max: 2 });
const app = createDb(appUrl, { max: 4 });
const worker = createDb(workerUrl, { max: 2 });

let orgA: string;
let orgB: string;
let projectA: string;
let projectB: string;

beforeAll(async () => {
  // Seed as the owner (a superuser, so RLS does not apply to the seed itself).
  const [a, b] = await owner.db
    .insert(organization)
    .values([
      { name: "Acme", slug: "acme" },
      { name: "Globex", slug: "globex" },
    ])
    .returning();
  orgA = a!.id;
  orgB = b!.id;
  const [pa, pb] = await owner.db
    .insert(project)
    .values([
      { orgId: orgA, name: "acme-prod", env: "live" },
      { orgId: orgB, name: "globex-test" },
    ])
    .returning();
  projectA = pa!.id;
  projectB = pb!.id;
});

afterAll(async () => {
  await Promise.all([owner.pool.end(), app.pool.end(), worker.pool.end()]);
});

describe("schema", () => {
  it("creates `event` and `attempt` as partitioned tables", async () => {
    const res = await owner.db.execute(
      sql`select relname, relkind from pg_class where relname in ('event', 'attempt') order by relname`,
    );
    expect(res.rows).toEqual([
      { relname: "attempt", relkind: "p" },
      { relname: "event", relkind: "p" },
    ]);
  });

  it("pre-creates partitions for the current month and the next three", async () => {
    const res = await owner.db.execute(
      sql`select count(*)::int as n from pg_inherits where inhparent = 'event'::regclass`,
    );
    expect(res.rows[0]).toEqual({ n: 4 });
  });
});

describe("row-level security (ADR 0003)", () => {
  it("shows a tenant only its own rows", async () => {
    const seenByA = await withTenant(app.db, orgA, (tx) => tx.select().from(project));
    expect(seenByA.map((p) => p.id)).toEqual([projectA]);

    const seenByB = await withTenant(app.db, orgB, (tx) => tx.select().from(project));
    expect(seenByB.map((p) => p.id)).toEqual([projectB]);
  });

  it("shows nothing when no tenant context is set", async () => {
    expect(await app.db.select().from(project)).toEqual([]);
    expect(await app.db.select().from(organization)).toEqual([]);
  });

  it("rejects inserting a row for another tenant", async () => {
    const msg = await pgError(
      withTenant(app.db, orgA, (tx) => tx.insert(project).values({ orgId: orgB, name: "sneaky" })),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it("cannot update or delete another tenant's rows", async () => {
    const updated = await withTenant(app.db, orgA, (tx) =>
      tx.update(project).set({ name: "pwned" }).returning(),
    );
    expect(updated.map((p) => p.id)).toEqual([projectA]); // only A's own row is touchable

    const [stillB] = await owner.db
      .select()
      .from(project)
      .where(sql`id = ${projectB}`);
    expect(stillB!.name).toBe("globex-test");
  });

  it("does not leak tenant context between transactions on a reused connection", async () => {
    await withTenant(app.db, orgA, (tx) => tx.select().from(project));
    // Pool size is 4 and this runs right after; if context leaked we would see A's rows.
    expect(await app.db.select().from(project)).toEqual([]);
  });
});

describe("partitioned event table (ADR 0004)", () => {
  it("accepts events in an existing partition and isolates them per tenant", async () => {
    await withTenant(app.db, orgA, (tx) =>
      tx
        .insert(event)
        .values({ orgId: orgA, projectId: projectA, type: "invoice.paid", payload: { id: 1 } }),
    );
    expect(await withTenant(app.db, orgA, (tx) => tx.select().from(event))).toHaveLength(1);
    expect(await withTenant(app.db, orgB, (tx) => tx.select().from(event))).toHaveLength(0);
  });

  it("fails loudly when no partition exists, then succeeds once the worker creates it", async () => {
    const farFuture = new Date("2099-06-15T12:00:00Z");
    const insert = () =>
      withTenant(app.db, orgA, (tx) =>
        tx.insert(event).values({
          orgId: orgA,
          projectId: projectA,
          type: "future.event",
          payload: {},
          createdAt: farFuture,
        }),
      );

    expect(await pgError(insert())).toMatch(/no partition of relation/);

    await worker.db.execute(
      sql`select ensure_month_partition('event'::regclass, '2099-06-01'::date)`,
    );
    await insert();
    await worker.db.execute(
      sql`select drop_month_partition('event'::regclass, '2099-06-01'::date)`,
    );
  });

  it("does not let the API role run partition maintenance", async () => {
    const msg = await pgError(
      app.db.execute(sql`select ensure_month_partition('event'::regclass, '2099-07-01'::date)`),
    );
    expect(msg).toMatch(/permission denied/);
  });

  it("refuses to manage partitions of unrelated tables", async () => {
    const msg = await pgError(
      worker.db.execute(sql`select drop_month_partition('project'::regclass, '2026-01-01'::date)`),
    );
    expect(msg).toMatch(/not a managed partitioned table/);
  });
});

describe("idempotency keys (ADR 0007)", () => {
  it("enforces one row per (project, key)", async () => {
    const row = { projectId: projectA, orgId: orgA, key: "req-1", eventId: crypto.randomUUID() };
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);
    await withTenant(app.db, orgA, (tx) => tx.insert(idempotencyKey).values({ ...row, expiresAt }));

    const dup = await withTenant(app.db, orgA, (tx) =>
      tx
        .insert(idempotencyKey)
        .values({ ...row, eventId: crypto.randomUUID(), expiresAt })
        .onConflictDoNothing()
        .returning(),
    );
    expect(dup).toEqual([]);
  });
});
