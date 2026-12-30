import {
  bigint,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Hooklane schema (see docs/architecture.md section 6).
 *
 * Notes:
 * - Every tenant table carries `org_id`. RLS policies live in the custom migration.
 * - `event` and `attempt` are range-partitioned by `created_at` (ADR 0004). Drizzle can't express
 *   partitioning, so the generated CREATE TABLE statements are edited by hand in 0000_*.sql.
 *   Partitioned tables can't be referenced by foreign keys on non-key columns, so
 *   `delivery.event_id` is validated by the application.
 * - `member.user_id` references the auth user table added with Better Auth in M2.
 */

export const memberRole = pgEnum("member_role", ["owner", "admin", "viewer"]);
export const projectEnv = pgEnum("project_env", ["test", "live"]);
export const endpointStatus = pgEnum("endpoint_status", ["enabled", "disabled", "auto_disabled"]);
export const deliveryStatus = pgEnum("delivery_status", ["pending", "delivered", "failed"]);
export const plan = pgEnum("plan", ["free", "pro"]);
export const subscriptionStatus = pgEnum("subscription_status", [
  "trialing",
  "active",
  "past_due",
  "canceled",
  "incomplete",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const organization = pgTable("organization", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: plan("plan").notNull().default("free"),
  createdAt: createdAt(),
});

export const member = pgTable(
  "member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    role: memberRole("role").notNull().default("viewer"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("member_org_user_uq").on(t.orgId, t.userId),
    index("member_user_idx").on(t.userId),
  ],
);

export const project = pgTable(
  "project",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    env: projectEnv("env").notNull().default("test"),
    createdAt: createdAt(),
  },
  (t) => [index("project_org_idx").on(t.orgId)],
);

export const apiKey = pgTable(
  "api_key",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Display prefix, e.g. `hl_live_ab12`. Never enough to authenticate. */
    prefix: text("prefix").notNull(),
    /** SHA-256 of the full key. The full key is shown once at creation. */
    hash: text("hash").notNull().unique(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("api_key_project_idx").on(t.projectId)],
);

export const endpoint = pgTable(
  "endpoint",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    description: text("description"),
    /** Empty array means "all event types". */
    eventTypes: text("event_types").array().notNull().default([]),
    secretCurrent: text("secret_current").notNull(),
    secretPrevious: text("secret_previous"),
    secretPreviousExpiresAt: timestamp("secret_previous_expires_at", { withTimezone: true }),
    status: endpointStatus("status").notNull().default("enabled"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    firstFailureAt: timestamp("first_failure_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("endpoint_project_idx").on(t.projectId, t.status)],
);

/** Partitioned by month on created_at (ADR 0004). */
export const event = pgTable(
  "event",
  {
    id: uuid("id").notNull().defaultRandom(),
    orgId: uuid("org_id").notNull(),
    projectId: uuid("project_id").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.createdAt] }),
    index("event_project_created_idx").on(t.projectId, t.createdAt.desc()),
    index("event_project_type_idx").on(t.projectId, t.type, t.createdAt.desc()),
  ],
);

/**
 * Idempotency keys live outside the partitioned `event` table because a unique index on a
 * partitioned table must include the partition key (ADR 0007). Rows expire after 24h.
 */
export const idempotencyKey = pgTable(
  "idempotency_key",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull(),
    key: text("key").notNull(),
    eventId: uuid("event_id").notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.key] }),
    index("idempotency_key_expires_idx").on(t.expiresAt),
  ],
);

export const delivery = pgTable(
  "delivery",
  {
    /** Also used as the `webhook-id` header, so receivers can deduplicate. */
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    eventId: uuid("event_id").notNull(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => endpoint.id, { onDelete: "cascade" }),
    status: deliveryStatus("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("delivery_event_idx").on(t.eventId),
    index("delivery_endpoint_status_idx").on(t.endpointId, t.status),
    index("delivery_status_next_idx").on(t.status, t.nextAttemptAt),
  ],
);

/** Partitioned by month on created_at (ADR 0004). */
export const attempt = pgTable(
  "attempt",
  {
    id: uuid("id").notNull().defaultRandom(),
    orgId: uuid("org_id").notNull(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => delivery.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    durationMs: integer("duration_ms"),
    responseStatus: integer("response_status"),
    responseBodySnippet: text("response_body_snippet"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.createdAt] }),
    index("attempt_delivery_idx").on(t.deliveryId, t.createdAt.desc()),
  ],
);

export const subscription = pgTable("subscription", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .unique()
    .references(() => organization.id, { onDelete: "cascade" }),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  plan: plan("plan").notNull().default("free"),
  status: subscriptionStatus("status").notNull().default("active"),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const usageCounter = pgTable(
  "usage_counter",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Billing period, formatted `YYYY-MM`. */
    period: text("period").notNull(),
    eventsCount: bigint("events_count", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.period] })],
);
