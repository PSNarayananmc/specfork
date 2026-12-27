import path from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintRepo } from "../src/fingerprint.js";
import {
  detectArchetype,
  runOfflineForkEngine,
} from "../src/forks/offline-engine.js";
import { validateForkResult } from "../src/forks/schema.js";

const fixturesDir = path.resolve(import.meta.dirname, "fixtures");
const nextFp = fingerprintRepo(path.join(fixturesDir, "nextjs-prisma"));
const expressFp = fingerprintRepo(path.join(fixturesDir, "express-drizzle"));

describe("offline fork engine", () => {
  const cases: Array<[string, string]> = [
    ["Add team member invites", "invites"],
    ["Add OAuth login and magic link auth", "auth"],
    ["Add Stripe subscription billing and checkout", "billing"],
    ["Allow users to delete or archive projects", "delete"],
    ["Add incoming HMAC webhook endpoint", "webhooks"],
    ["Add avatar image file upload", "upload"],
    ["Add CSV export for invoices", "export"],
    ["Send weekly digest email notification", "email"],
    ["Add search, filter, and pagination", "search"],
    ["Expose a rate-limited public API endpoint with API keys", "public-api"],
    ["Refactor dashboard chart layout", "general"],
  ];

  it.each(cases)(
    "routes %j to archetype %s and produces valid Zod-checked forks",
    (task, expectedArchetype) => {
      expect(detectArchetype(task)).toBe(expectedArchetype);
      const analysis = runOfflineForkEngine(task, nextFp);
      expect(analysis.engine).toBe("offline");
      expect(analysis.archetype).toBe(expectedArchetype);
      expect(analysis.forks.length).toBeGreaterThanOrEqual(2);
      expect(analysis.forks.length).toBeLessThanOrEqual(5);
      expect(() =>
        validateForkResult({
          forks: analysis.forks,
          likelyFiles: analysis.likelyFiles,
          nonGoals: analysis.nonGoals,
        }),
      ).not.toThrow();
    },
  );

  it("tailors invites forks to detected Prisma Membership/Invite models and Resend", () => {
    const analysis = runOfflineForkEngine("Add team member invites", nextFp);
    const json = JSON.stringify(analysis);
    expect(json).toContain("Membership");
    expect(json).toContain("Invite");
    expect(json).toContain("Resend");
    expect(json).toContain("prisma/schema.prisma");
  });

  it("tailors upload and webhook forks to Express + S3 + BullMQ fingerprint", () => {
    const upload = runOfflineForkEngine("Add file upload for attachments", expressFp);
    expect(JSON.stringify(upload)).toContain("S3");
    expect(upload.forks[0]?.recommended).toBe(0);

    const webhooks = runOfflineForkEngine("Add incoming webhook handler", expressFp);
    expect(JSON.stringify(webhooks)).toContain("BullMQ");
    expect(webhooks.forks[2]?.recommended).toBe(0);
  });
});
