import { describe, expect, it } from "vitest";
import { apiEnvSchema, parseEnv } from "../src";

describe("parseEnv", () => {
  it("applies defaults and coerces numbers", () => {
    const env = parseEnv(apiEnvSchema, {
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      API_PORT: "4000",
    });
    expect(env.API_PORT).toBe(4000);
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("reports every problem at once", () => {
    expect(() => parseEnv(apiEnvSchema, { API_PORT: "nope" })).toThrow(
      /DATABASE_URL[\s\S]*API_PORT/,
    );
  });
});
