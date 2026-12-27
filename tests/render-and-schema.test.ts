import { describe, expect, it } from "vitest";
import { validateForkResult } from "../src/forks/schema.js";
import { renderDecisionContract } from "../src/render.js";
import { slugifyTask } from "../src/storage.js";
import type { SpecContract } from "../src/types.js";

describe("ForkResultSchema", () => {
  it("rejects fewer than 2 forks", () => {
    expect(() =>
      validateForkResult({
        forks: [
          {
            id: "one",
            question: "Should we enable feature?",
            options: [{ label: "Yes" }, { label: "No" }],
            recommended: 0,
          },
        ],
        nonGoals: ["No v2 migration"],
      }),
    ).toThrow();
  });

  it("rejects more than 5 forks", () => {
    const fork = (i: number) => ({
      id: `fork_${i}`,
      question: `Question number ${i}?`,
      options: [{ label: "A" }, { label: "B" }],
      recommended: 0,
    });
    expect(() =>
      validateForkResult({
        forks: [1, 2, 3, 4, 5, 6].map(fork),
        nonGoals: ["No extras"],
      }),
    ).toThrow();
  });

  it("rejects out-of-bounds recommended index and non-question strings", () => {
    expect(() =>
      validateForkResult({
        forks: [
          {
            id: "q_one",
            question: "Not ending with question mark",
            options: [{ label: "A" }, { label: "B" }],
            recommended: 0,
          },
          {
            id: "q_two",
            question: "Valid question?",
            options: [{ label: "A" }, { label: "B" }],
            recommended: 3,
          },
        ],
        nonGoals: ["No extras"],
      }),
    ).toThrow();
  });
});

describe("renderDecisionContract & slugifyTask", () => {
  it("creates clean short slugs", () => {
    expect(slugifyTask("Add team member invites")).toBe("team-member-invites");
    expect(slugifyTask("Implement Stripe subscription billing!")).toBe(
      "stripe-subscription-billing",
    );
  });

  it("renders a crisp 12–18 line Decision Contract markdown block", () => {
    const contract: SpecContract = {
      task: "Add team member invites",
      slug: "team-member-invites",
      stackSummary: "Next.js App Router · Prisma (multi-tenant: orgId) · NextAuth · Resend",
      decisions: [
        {
          id: "existing_user_invite",
          question: "What happens when an existing user is invited to another org?",
          choice: "Add Membership row and reuse account",
          reason: "Membership model detected in prisma/schema.prisma",
          recommended: true,
        },
        {
          id: "invite_expiry",
          question: "How should invite link expiry and re-sending behave?",
          choice: "7-day expiry; re-inviting rotates token",
        },
        {
          id: "inviter_role_ceiling",
          question: "Who can invite new members and assign roles?",
          choice: "Only OWNER/ADMIN; cannot invite above own role",
        },
        {
          id: "email_delivery_failure",
          question: "What if Resend fails when sending the invite?",
          choice: "Persist Invite row first, return retryable warning",
        },
      ],
      nonGoals: ["No bulk CSV invite import", "No SCIM / SSO auto-provisioning"],
      createdAt: "2026-12-26T00:00:00.000Z",
    };

    const md = renderDecisionContract(contract);
    const lines = md.split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(12);
    expect(lines.length).toBeLessThanOrEqual(18);
    expect(md).toContain("# Decision Contract: Add team member invites");
    expect(md).toContain("**Stack Context:**");
    expect(md).toContain("## Locked Decisions");
    expect(md).toContain("## Explicit Non-Goals");
    expect(md).toContain("_Implement strictly per these decisions.");
  });
});
