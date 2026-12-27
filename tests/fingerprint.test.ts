import path from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintRepo } from "../src/fingerprint.js";

const fixturesDir = path.resolve(import.meta.dirname, "fixtures");

describe("fingerprintRepo", () => {
  it("detects Next.js App Router + Prisma models, tenant column, and SaaS integrations", () => {
    const fp = fingerprintRepo(path.join(fixturesDir, "nextjs-prisma"));
    expect(fp.languages).toContain("TypeScript");
    expect(fp.frameworks).toContain("Next.js App Router");
    expect(fp.orm?.name).toBe("Prisma");
    expect(fp.orm?.schemaPath).toBe("prisma/schema.prisma");
    expect(fp.orm?.models).toEqual(["Organization", "User", "Membership", "Invite"]);
    expect(fp.multiTenant).toBe(true);
    expect(fp.tenantColumns).toContain("orgId");
    expect(fp.auth).toContain("NextAuth");
    expect(fp.email).toContain("Resend");
    expect(fp.payments).toContain("Stripe");
    expect(fp.rateLimiting).toContain("Upstash");
    expect(fp.compactSummary).toContain("Next.js App Router");
    expect(fp.compactSummary).toContain("Prisma (multi-tenant: orgId)");
  });

  it("detects Express + Drizzle tables, workspaceId, Clerk, S3, and BullMQ", () => {
    const fp = fingerprintRepo(path.join(fixturesDir, "express-drizzle"));
    expect(fp.frameworks).toContain("Express");
    expect(fp.orm?.name).toBe("Drizzle");
    expect(fp.orm?.models).toEqual(["workspaces", "projects", "files"]);
    expect(fp.multiTenant).toBe(true);
    expect(fp.tenantColumns).toContain("workspaceId");
    expect(fp.auth).toContain("Clerk");
    expect(fp.storage).toContain("S3");
    expect(fp.queues).toContain("BullMQ");
  });

  it("detects Python FastAPI + raw SQL tables, tenant_id, JWT, and Celery", () => {
    const fp = fingerprintRepo(path.join(fixturesDir, "fastapi-sql"));
    expect(fp.languages).toContain("Python");
    expect(fp.frameworks).toContain("FastAPI");
    expect(fp.orm?.name).toBe("SQL");
    expect(fp.orm?.models).toEqual(["tenants", "users", "invoices"]);
    expect(fp.multiTenant).toBe(true);
    expect(fp.tenantColumns).toContain("tenant_id");
    expect(fp.auth).toContain("JWT");
    expect(fp.queues).toContain("Celery");
  });

  it("handles an empty/unknown directory gracefully without throwing", () => {
    const fp = fingerprintRepo("/tmp/specfork-nonexistent-dir-check");
    expect(fp.frameworks).toEqual([]);
    expect(fp.multiTenant).toBe(false);
    expect(fp.compactSummary).toBe("Generic repo");
  });
});
