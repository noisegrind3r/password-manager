import { sql } from "drizzle-orm";
import { describe, expect, inject, test } from "vitest";
import { z } from "zod";
import { buildApp } from "../src/app";
import { errors } from "../src/http/errors";
import { parse } from "../src/http/validate";
import { testConfig, useTestApp } from "./helpers";

const t = useTestApp();

describe("app foundation", () => {
  test("health endpoint answers", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });

  test("unknown routes return a problem document", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/v1/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.json()).toMatchObject({ status: 404, code: "not_found" });
  });

  test("AppError maps to its status, code and extra fields", async () => {
    t.app.get("/test/conflict", async () => {
      throw errors.conflict("changed", { current: { id: "x" } });
    });
    const res = await t.app.inject({ method: "GET", url: "/test/conflict" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: "conflict", title: "changed", current: { id: "x" } });
  });

  test("validation failures list the offending fields", async () => {
    t.app.post("/test/validate", async (req) => parse(z.object({ a: z.int() }), req.body));
    const res = await t.app.inject({ method: "POST", url: "/test/validate", payload: { a: "x" } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "validation_error", issues: [{ path: "a" }] });
  });

  test("malformed JSON is a validation error", async () => {
    t.app.post("/test/json", async () => ({ ok: true }));
    const res = await t.app.inject({
      method: "POST",
      url: "/test/json",
      headers: { "content-type": "application/json" },
      payload: "{bad",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "validation_error" });
  });

  test("unexpected errors do not leak details", async () => {
    t.app.get("/test/crash", async () => {
      throw new Error("database password is hunter2");
    });
    const res = await t.app.inject({ method: "GET", url: "/test/crash" });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("hunter2");
    expect(res.json()).toMatchObject({ code: "internal_error" });
  });

  test("migrations created the schema", async () => {
    const rows = await t.db.execute(sql`select count(*)::int as n from users`);
    expect(rows[0]).toEqual({ n: 0 });
  });

  test("the auth rate limit can be configured", async () => {
    const app = await buildApp({
      db: t.db,
      config: testConfig(inject("databaseUrl")),
      logger: false,
      authRateLimit: { max: 2, timeWindow: "1 minute" },
    });
    try {
      const prelogin = () =>
        app.inject({ method: "POST", url: "/api/v1/auth/prelogin", payload: { email: "a@b.cd" } });
      expect((await prelogin()).statusCode).toBe(200);
      expect((await prelogin()).statusCode).toBe(200);
      expect((await prelogin()).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });
});
