import type { ForkAnalysis, ForkResult, RepoFingerprint } from "../types.js";
import { validateForkResult } from "./schema.js";

export type ArchetypeId =
  | "invites"
  | "auth"
  | "billing"
  | "delete"
  | "webhooks"
  | "upload"
  | "export"
  | "email"
  | "search"
  | "public-api"
  | "general";

const ARCHETYPE_PATTERNS: Array<{ id: ArchetypeId; patterns: RegExp[] }> = [
  {
    id: "invites",
    patterns: [
      /\binvit(e|es|ing|ation)\b/i,
      /\bteam member/i,
      /\badd member/i,
      /\bworkspace member/i,
      /\bcollaborator/i,
      /\bseat(s)?\b/i,
    ],
  },
  {
    id: "webhooks",
    patterns: [/\bwebhook/i, /\bhmac\b/i, /\bevent callback/i, /\bwebhook endpoint/i],
  },
  {
    id: "export",
    patterns: [
      /\bexport\b/i,
      /\bcsv\b/i,
      /\bxlsx\b/i,
      /\bdownload report/i,
      /\bbulk export/i,
      /\bpdf report/i,
    ],
  },
  {
    id: "billing",
    patterns: [
      /\bbilling\b/i,
      /\bpayment/i,
      /\bstripe\b/i,
      /\bsubscription/i,
      /\bcheckout\b/i,
      /\binvoice/i,
      /\bupgrade\b/i,
      /\bdowngrade\b/i,
      /\bpricing\b/i,
      /\bplan\b/i,
      /\btrial\b/i,
    ],
  },
  {
    id: "delete",
    patterns: [
      /\bdelete\b/i,
      /\bsoft[- ]?delete/i,
      /\barchive\b/i,
      /\bpurge\b/i,
      /\bdeactivate\b/i,
      /\bgdpr\b/i,
      /\berase\b/i,
      /\btrash\b/i,
    ],
  },
  {
    id: "upload",
    patterns: [
      /\bupload/i,
      /\bavatar\b/i,
      /\battachment/i,
      /\bfile upload/i,
      /\bimage upload/i,
      /\bpresigned\b/i,
      /\bs3\b/i,
      /\br2\b/i,
    ],
  },
  {
    id: "email",
    patterns: [
      /\bemail\b/i,
      /\bnotif(y|ication|ications)\b/i,
      /\bdigest\b/i,
      /\breminder\b/i,
      /\bnewsletter\b/i,
      /\balert email/i,
    ],
  },
  {
    id: "search",
    patterns: [
      /\bsearch\b/i,
      /\bfilter(s|ing)?\b/i,
      /\bpaginat(e|ion)\b/i,
      /\bautocomplete\b/i,
      /\bfacet/i,
    ],
  },
  {
    id: "public-api",
    patterns: [
      /\bpublic api\b/i,
      /\brate[- ]?limit/i,
      /\bapi key/i,
      /\bpublic endpoint/i,
      /\bopen endpoint/i,
      /\bthrottl/i,
    ],
  },
  {
    id: "auth",
    patterns: [
      /\bauth\b/i,
      /\blogin\b/i,
      /\bsign[- ]?in\b/i,
      /\bsign[- ]?up\b/i,
      /\bpassword\b/i,
      /\boauth\b/i,
      /\bmagic link/i,
      /\bsso\b/i,
      /\bsession\b/i,
      /\b2fa\b/i,
      /\bmfa\b/i,
    ],
  },
];

export function detectArchetype(task: string): ArchetypeId {
  for (const entry of ARCHETYPE_PATTERNS) {
    if (entry.patterns.some((re) => re.test(task))) {
      return entry.id;
    }
  }
  return "general";
}

function findModel(fp: RepoFingerprint, candidates: string[]): string | undefined {
  const models = fp.orm?.models ?? [];
  for (const c of candidates) {
    const found = models.find((m) => m.toLowerCase() === c.toLowerCase());
    if (found) return found;
  }
  return undefined;
}

function schemaRef(fp: RepoFingerprint): string {
  return fp.orm?.schemaPath ?? (fp.orm ? `${fp.orm.name} schema` : "database schema");
}

function inferLikelyFiles(fp: RepoFingerprint, extras: string[] = []): string[] {
  const files: string[] = [];
  if (fp.orm?.schemaPath) files.push(fp.orm.schemaPath);
  if (fp.frameworks.includes("Next.js App Router")) {
    files.push("src/app/api/**");
  } else if (fp.frameworks.includes("Next.js Pages")) {
    files.push("src/pages/api/**");
  } else if (
    fp.frameworks.includes("Express") ||
    fp.frameworks.includes("Fastify") ||
    fp.frameworks.includes("Hono")
  ) {
    files.push("src/routes/**");
  } else if (fp.frameworks.includes("FastAPI")) {
    files.push("app/routers/**");
  }
  files.push(...extras);
  return [...new Set(files)].slice(0, 8);
}

function buildInvitesForks(fp: RepoFingerprint): ForkResult {
  const membershipModel = findModel(fp, ["Membership", "Member", "OrganizationMember", "WorkspaceMember"]);
  const inviteModel = findModel(fp, ["Invite", "Invitation"]);
  const tenantCol = fp.tenantColumns[0];
  const emailProvider = fp.email[0];
  const schema = schemaRef(fp);

  return {
    forks: [
      {
        id: "existing_user_invite",
        question: "What happens when an existing user is invited to another org?",
        options: [
          {
            label: membershipModel
              ? `Add ${membershipModel} row and reuse account`
              : "Link existing account via membership join row",
            reason: membershipModel
              ? `${membershipModel} model detected in ${schema}`
              : tenantCol
                ? `Supports multi-tenant scoping on ${tenantCol}`
                : "Avoids duplicate email accounts",
          },
          {
            label: "Reject invite and ask them to sign in",
            reason: "Simplest constraint when users belong to one org",
          },
          {
            label: "Require a separate account per org",
            reason: "Strict tenant isolation, higher user friction",
          },
        ],
        recommended: 0,
      },
      {
        id: "invite_expiry",
        question: "How should invite link expiry and re-sending behave?",
        options: [
          {
            label: "7-day expiry; re-inviting rotates token",
            reason: "Invalidates stale links automatically",
          },
          {
            label: "24-hour expiry; re-inviting rotates token",
            reason: "Tighter security for sensitive workspaces",
          },
          {
            label: "No expiry until explicitly revoked",
            reason: "Lower friction but higher leaked-link risk",
          },
        ],
        recommended: 0,
      },
      {
        id: "inviter_role_ceiling",
        question: "Who can invite new members and assign roles?",
        options: [
          {
            label: "Only OWNER/ADMIN; cannot invite above own role",
            reason: fp.auth[0]
              ? `Standard RBAC guard with ${fp.auth[0]}`
              : "Prevents privilege escalation",
          },
          {
            label: "Any member can invite MEMBER role only",
            reason: "Viral growth at the cost of looser governance",
          },
          {
            label: "Only OWNER can invite",
            reason: "Strictest control for small teams",
          },
        ],
        recommended: 0,
      },
      {
        id: "email_delivery_failure",
        question: emailProvider
          ? `What if ${emailProvider} fails when sending the invite?`
          : "What if email delivery fails when sending the invite?",
        options: [
          {
            label: inviteModel
              ? `Persist ${inviteModel} row, return retryable warning`
              : "Persist invite row first, return retryable warning",
            reason: emailProvider
              ? `Allows manual resend if ${emailProvider} is degraded`
              : "Prevents losing invite state on transient failure",
          },
          {
            label: "Roll back invite row and return 502 error",
            reason: "Guarantees no orphaned pending invites",
          },
          {
            label: fp.queues[0]
              ? `Enqueue retry via ${fp.queues[0]}`
              : "Queue async retry in background job",
            reason: fp.queues[0]
              ? `${fp.queues[0]} detected in repo`
              : "Decouples HTTP latency from email delivery",
          },
        ],
        recommended: fp.queues[0] ? 2 : 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, emailProvider ? ["src/lib/email.*"] : []),
    nonGoals: [
      "No bulk CSV invite import",
      "No SCIM / SSO auto-provisioning",
    ],
  };
}

function buildAuthForks(fp: RepoFingerprint): ForkResult {
  const authProvider = fp.auth[0];
  const emailProvider = fp.email[0];
  const tenantCol = fp.tenantColumns[0];

  return {
    forks: [
      {
        id: "session_strategy",
        question: "Which session storage strategy should this auth flow use?",
        options: [
          {
            label: authProvider
              ? `Reuse existing ${authProvider} session model`
              : "Database-backed session with HttpOnly cookie",
            reason: authProvider
              ? `${authProvider} already installed in repo`
              : "Allows instant server-side revocation",
          },
          {
            label: "Short-lived JWT access + rotating refresh token",
            reason: "Better for mobile or stateless API clients",
          },
          {
            label: "Stateless signed cookie only",
            reason: "Zero DB reads, cannot revoke before expiry",
          },
        ],
        recommended: 0,
      },
      {
        id: "email_verification",
        question: "Must users verify their email before accessing protected routes?",
        options: [
          {
            label: "Require verification before sensitive writes",
            reason: emailProvider
              ? `Balanced UX using ${emailProvider}`
              : "Blocks abuse without locking read-only onboarding",
          },
          {
            label: "Hard-block all access until verified",
            reason: "Strictest anti-spam guarantee",
          },
          {
            label: "Skip verification for v1",
            reason: "Fastest onboarding, higher fake-account risk",
          },
        ],
        recommended: 0,
      },
      {
        id: "account_linking",
        question: "How should matching emails across login methods behave?",
        options: [
          {
            label: "Auto-link only when provider verifies email",
            reason: "Prevents account takeover via unverified OAuth",
          },
          {
            label: "Block signup and prompt existing login method",
            reason: "Safest explicit behavior",
          },
          {
            label: "Always merge accounts on email match",
            reason: "Higher takeover risk without verification check",
          },
        ],
        recommended: 0,
      },
      {
        id: "post_login_scope",
        question: tenantCol
          ? `Which ${tenantCol} should a multi-org user land in after login?`
          : "Where should users land after successful authentication?",
        options: [
          {
            label: "Last active workspace, else first membership",
            reason: "Matches standard SaaS multi-tenant UX",
          },
          {
            label: "Always show workspace picker screen",
            reason: "Explicit context before any mutations",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, ["src/lib/auth.*", "middleware.*"]),
    nonGoals: [
      "No enterprise SAML / SCIM",
      "No hardware security key (WebAuthn) support",
    ],
  };
}

function buildBillingForks(fp: RepoFingerprint): ForkResult {
  const provider = fp.payments[0] ?? "payment provider";
  const tenantCol = fp.tenantColumns[0];

  return {
    forks: [
      {
        id: "billing_entity",
        question: tenantCol
          ? `Should subscriptions attach to the ${tenantCol} or individual user?`
          : "Should subscriptions attach to an org/team or an individual user?",
        options: [
          {
            label: tenantCol
              ? `Attach subscription to ${tenantCol}`
              : "Attach subscription to org/workspace",
            reason: tenantCol
              ? `Matches multi-tenant column ${tenantCol}`
              : "Supports team seats cleanly later",
          },
          {
            label: "Attach subscription to individual user",
            reason: "Simpler for single-player B2C apps",
          },
        ],
        recommended: 0,
      },
      {
        id: "webhook_source_of_truth",
        question: `When do we unlock paid features after ${provider} checkout?`,
        options: [
          {
            label: "Only after verified webhook updates DB",
            reason: "Prevents spoofed client redirects granting access",
          },
          {
            label: "Optimistic unlock on return URL, reconcile via webhook",
            reason: "Instant UX, requires careful rollback handling",
          },
        ],
        recommended: 0,
      },
      {
        id: "downgrade_behavior",
        question: "How should cancellations and downgrades take effect?",
        options: [
          {
            label: "Cancel at period end; keep access until then",
            reason: "Standard fair billing expectation",
          },
          {
            label: "Immediate downgrade with prorated credit",
            reason: "More edge cases around over-limit resources",
          },
          {
            label: "Immediate downgrade without proration",
            reason: "Simplest logic, higher churn friction",
          },
        ],
        recommended: 0,
      },
      {
        id: "past_due_grace",
        question: "What happens when a renewal payment fails (past_due)?",
        options: [
          {
            label: "7-day read-write grace period with banner",
            reason: "Avoids punishing recoverable card failures",
          },
          {
            label: "Drop to read-only until card is updated",
            reason: "Protects margin while keeping user data safe",
          },
          {
            label: "Hard-lock paid routes immediately",
            reason: "Highest support-ticket risk",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, ["src/lib/billing.*", "src/app/api/webhooks/**"]),
    nonGoals: [
      "No usage-based metered billing",
      "No custom enterprise invoicing / POs",
    ],
  };
}

function buildDeleteForks(fp: RepoFingerprint): ForkResult {
  const tenantCol = fp.tenantColumns[0];

  return {
    forks: [
      {
        id: "delete_strategy",
        question: "Should deletion be soft-delete (recoverable) or permanent?",
        options: [
          {
            label: "Soft delete via deletedAt timestamp",
            reason: "Supports undo, auditing, and safe recovery",
          },
          {
            label: "Hard delete immediately from database",
            reason: "Zero tombstone filtering, irreversible",
          },
          {
            label: "Soft delete now, purge permanently after 30 days",
            reason: "Best GDPR balance if scheduled job exists",
          },
        ],
        recommended: fp.queues[0] ? 2 : 0,
      },
      {
        id: "child_record_cascade",
        question: "How should related child records behave on delete?",
        options: [
          {
            label: "Block delete if active child records exist",
            reason: "Safest default against accidental data loss",
          },
          {
            label: "Cascade delete all child records",
            reason: "Clean removal, must show clear warning count",
          },
          {
            label: "Nullify foreign keys / reassign to fallback",
            reason: "Preserves historical analytics and audit logs",
          },
        ],
        recommended: 0,
      },
      {
        id: "delete_permissions",
        question: tenantCol
          ? `Who inside the ${tenantCol} can perform this delete?`
          : "Who is allowed to perform this delete?",
        options: [
          {
            label: "Creator or ADMIN/OWNER only",
            reason: "Prevents accidental team-wide loss",
          },
          {
            label: "OWNER/ADMIN only",
            reason: "Strictest governance",
          },
          {
            label: "Any authenticated member in scope",
            reason: "Fast collaboration, higher risk",
          },
        ],
        recommended: 0,
      },
      {
        id: "unique_constraints",
        question: "Can a deleted item's unique slug or email be reused?",
        options: [
          {
            label: "Allow reuse after soft-delete via partial unique index",
            reason: "Avoids confusing 'already taken' errors",
          },
          {
            label: "Reserve forever to keep URLs and logs unambiguous",
            reason: "Simpler schema constraints",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp),
    nonGoals: [
      "No self-serve trash bin restore UI",
      "No automated legal-hold retention engine",
    ],
  };
}

function buildWebhooksForks(fp: RepoFingerprint): ForkResult {
  const queue = fp.queues[0];

  return {
    forks: [
      {
        id: "signature_verification",
        question: "How should incoming webhook requests be verified?",
        options: [
          {
            label: "Verify HMAC signature over raw body + timestamp",
            reason: "Blocks spoofing and replay attacks",
          },
          {
            label: "Shared bearer secret header",
            reason: "Simpler, weaker against payload tampering",
          },
        ],
        recommended: 0,
      },
      {
        id: "idempotency",
        question: "How should duplicate webhook deliveries be handled?",
        options: [
          {
            label: "Store event ID and skip already-processed events",
            reason: fp.orm
              ? `Backed by unique constraint in ${fp.orm.name}`
              : "Prevents double-charging or duplicate mutations",
          },
          {
            label: "Make handlers naturally idempotent (upsert state)",
            reason: "Works well if event history table is unwanted",
          },
        ],
        recommended: 0,
      },
      {
        id: "processing_mode",
        question: "Should webhook events process inline or asynchronously?",
        options: [
          {
            label: queue
              ? `Ack 200 fast, enqueue via ${queue}`
              : "Ack 200 after persisting event, process async",
            reason: queue
              ? `${queue} detected in repo`
              : "Avoids provider timeouts and retry storms",
          },
          {
            label: "Process synchronously before returning 200",
            reason: "Simpler for fast (<500ms) single DB updates",
          },
        ],
        recommended: queue ? 0 : 1,
      },
      {
        id: "failure_retry",
        question: "What happens when processing a webhook fails?",
        options: [
          {
            label: "Return non-2xx so sender retries with backoff",
            reason: "Zero extra infrastructure for v1",
          },
          {
            label: "Persist to failed-events table for manual replay",
            reason: "Easier debugging in production",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, ["src/app/api/webhooks/**"]),
    nonGoals: [
      "No customer-facing outbound webhook builder UI",
      "No real-time webhook inspector dashboard",
    ],
  };
}

function buildUploadForks(fp: RepoFingerprint): ForkResult {
  const storage = fp.storage[0];

  return {
    forks: [
      {
        id: "upload_transport",
        question: "Should files upload through the app server or directly to storage?",
        options: [
          {
            label: storage
              ? `Direct client upload to ${storage} via presigned URL`
              : "Direct-to-storage presigned URL upload",
            reason: storage
              ? `${storage} detected; keeps server memory free`
              : "Avoids body-size limits and server bottlenecks",
          },
          {
            label: "Proxy multipart upload through API route",
            reason: "Simpler for small (<5MB) files",
          },
        ],
        recommended: storage ? 0 : 1,
      },
      {
        id: "file_limits",
        question: "What file size and MIME type restrictions should apply?",
        options: [
          {
            label: "Strict allowlist + 10MB cap validated server-side",
            reason: "Stops executable uploads and storage abuse",
          },
          {
            label: "Images only (JPEG/PNG/WebP), 5MB cap",
            reason: "Tightest constraint for avatars/thumbnails",
          },
          {
            label: "Documents + images, 25MB cap",
            reason: "Good for team attachments",
          },
        ],
        recommended: 0,
      },
      {
        id: "access_visibility",
        question: "Should uploaded files be publicly readable or signed per request?",
        options: [
          {
            label: "Private bucket with short-lived signed read URLs",
            reason: fp.multiTenant
              ? `Protects tenant files (${fp.tenantColumns[0]})`
              : "Safe default for user-uploaded content",
          },
          {
            label: "Public CDN URL with unguessable UUID key",
            reason: "Fastest caching for public avatars/assets",
          },
        ],
        recommended: 0,
      },
      {
        id: "orphan_cleanup",
        question: "What happens if an upload succeeds but saving the record fails?",
        options: [
          {
            label: "Mark pending and clean up unattached objects later",
            reason: "Prevents permanent orphaned storage costs",
          },
          {
            label: "Best-effort immediate delete on error",
            reason: "Zero cron job needed for v1",
          },
        ],
        recommended: 1,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, storage ? ["src/lib/storage.*"] : []),
    nonGoals: [
      "No video transcoding or OCR pipeline",
      "No antivirus scanning daemon in v1",
    ],
  };
}

function buildExportForks(fp: RepoFingerprint): ForkResult {
  const queue = fp.queues[0];
  const tenantCol = fp.tenantColumns[0];

  return {
    forks: [
      {
        id: "export_execution",
        question: "Should exports stream inline or run as a background job?",
        options: [
          {
            label: "Stream inline up to row cap (e.g. 10,000 rows)",
            reason: "Instant UX with zero job-tracking UI",
          },
          {
            label: queue
              ? `Run async via ${queue} and email download link`
              : "Generate async and provide polling status URL",
            reason: queue
              ? `Uses existing ${queue} setup`
              : "Handles arbitrarily large datasets safely",
          },
        ],
        recommended: queue ? 1 : 0,
      },
      {
        id: "export_columns",
        question: "Which fields and filters should be included in the export?",
        options: [
          {
            label: "Match active UI filters with safe explicit column list",
            reason: "Never accidentally leaks internal tokens/hashes",
          },
          {
            label: "Export all non-sensitive columns in scope",
            reason: "More complete for spreadsheet power users",
          },
        ],
        recommended: 0,
      },
      {
        id: "export_scope",
        question: tenantCol
          ? `Who inside ${tenantCol} is allowed to export data?`
          : "Who is allowed to trigger bulk exports?",
        options: [
          {
            label: "OWNER/ADMIN only, logged for audit",
            reason: "Prevents silent mass data exfiltration",
          },
          {
            label: "Any authenticated user within their own scope",
            reason: "Self-serve convenience for teams",
          },
        ],
        recommended: 0,
      },
      {
        id: "csv_safety",
        question: "How should spreadsheet formula injection be handled?",
        options: [
          {
            label: "Prefix cells starting with =, +, -, @ with quote",
            reason: "Mitigates Excel/Sheets formula injection",
          },
          {
            label: "Standard RFC 4180 CSV escaping only",
            reason: "Unmodified values for programmatic consumers",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp),
    nonGoals: [
      "No scheduled recurring report emails",
      "No custom drag-and-drop column builder",
    ],
  };
}

function buildEmailForks(fp: RepoFingerprint): ForkResult {
  const emailProvider = fp.email[0];
  const queue = fp.queues[0];

  return {
    forks: [
      {
        id: "delivery_mode",
        question: emailProvider
          ? `Should ${emailProvider} sends happen inline or in background?`
          : "Should emails send inline or via a background job?",
        options: [
          {
            label: queue
              ? `Enqueue via ${queue} with retries`
              : "Persist intent, send async with retryable status",
            reason: queue
              ? `${queue} detected in repo`
              : "Prevents slow HTTP responses when mail fails",
          },
          {
            label: "Send inline and return non-blocking warning on error",
            reason: "Zero queue dependency for low-volume v1",
          },
        ],
        recommended: queue ? 0 : 1,
      },
      {
        id: "user_preferences",
        question: "Do users need per-category unsubscribe preferences?",
        options: [
          {
            label: "Yes for non-transactional; transactional always sends",
            reason: "Compliant with CAN-SPAM and user expectations",
          },
          {
            label: "Single global email opt-out toggle",
            reason: "Simplest schema for v1",
          },
        ],
        recommended: 0,
      },
      {
        id: "deduplication",
        question: "How should duplicate alerts or reminders be prevented?",
        options: [
          {
            label: "Idempotency key per (recipient, event, window)",
            reason: "Prevents spam bursts during retries",
          },
          {
            label: "Allow send on every trigger",
            reason: "Only safe for user-initiated transactional emails",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, emailProvider ? ["src/lib/email.*"] : []),
    nonGoals: [
      "No visual drag-and-drop email template editor",
      "No SMS or push notification channels",
    ],
  };
}

function buildSearchForks(fp: RepoFingerprint): ForkResult {
  const tenantCol = fp.tenantColumns[0];

  return {
    forks: [
      {
        id: "pagination_style",
        question: "Which pagination strategy should the endpoint return?",
        options: [
          {
            label: "Cursor pagination with stable sort tie-breaker",
            reason: "No skipped/duplicated rows during live writes",
          },
          {
            label: "Offset/limit pagination with total count",
            reason: "Allows jumping to arbitrary page numbers",
          },
        ],
        recommended: 0,
      },
      {
        id: "search_backend",
        question: "Which matching strategy fits this query volume?",
        options: [
          {
            label: "Database ILIKE / full-text index in existing DB",
            reason: fp.orm
              ? `Zero new infra alongside ${fp.orm.name}`
              : "Simplest path before adding external search",
          },
          {
            label: "Prefix-only match for fast autocomplete",
            reason: "Index-friendly on large tables",
          },
          {
            label: "Dedicated search index sync (e.g. Meilisearch/Algolia)",
            reason: "Best typo tolerance, adds sync complexity",
          },
        ],
        recommended: 0,
      },
      {
        id: "tenant_isolation",
        question: tenantCol
          ? `Confirm search filters strictly by ${tenantCol}?`
          : "How should authorization filter search results?",
        options: [
          {
            label: tenantCol
              ? `Always enforce ${tenantCol} in base query`
              : "Apply caller auth scope before filters/counts",
            reason: "Prevents cross-tenant data leakage",
          },
          {
            label: "Public catalog search (no tenant filter)",
            reason: "Only appropriate for intentionally public data",
          },
        ],
        recommended: 0,
      },
      {
        id: "empty_query",
        question: "What should happen on an empty query or max page size?",
        options: [
          {
            label: "Return newest items, clamp limit to 100",
            reason: "Safe default against unbounded queries",
          },
          {
            label: "Require min 2 characters before searching",
            reason: "Avoids full-table scans on short prefixes",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp),
    nonGoals: [
      "No semantic/vector embeddings search",
      "No saved search alerts",
    ],
  };
}

function buildPublicApiForks(fp: RepoFingerprint): ForkResult {
  const rateLimiter = fp.rateLimiting[0];

  return {
    forks: [
      {
        id: "api_auth",
        question: "How should external callers authenticate to this endpoint?",
        options: [
          {
            label: "Scoped API key stored hashed in DB",
            reason: "Supports rotation and least-privilege scopes",
          },
          {
            label: "Public unauthenticated read-only endpoint",
            reason: "Lowest friction; requires strict rate limiting",
          },
          {
            label: "Reuse existing user session/JWT",
            reason: "Best for first-party web/mobile clients only",
          },
        ],
        recommended: 0,
      },
      {
        id: "rate_limit_strategy",
        question: rateLimiter
          ? `How should ${rateLimiter} rate limits be keyed and enforced?`
          : "How should rate limiting be keyed and enforced?",
        options: [
          {
            label: rateLimiter
              ? `Per API key/IP via ${rateLimiter}, return 429`
              : "Per API key/IP sliding window, return 429 + Retry-After",
            reason: rateLimiter
              ? `${rateLimiter} already installed in repo`
              : "Protects endpoint from noisy neighbors",
          },
          {
            label: "Global fixed window limit at gateway/proxy",
            reason: "Zero app-layer code if proxy handles it",
          },
        ],
        recommended: 0,
      },
      {
        id: "versioning",
        question: "How should breaking response changes be managed?",
        options: [
          {
            label: "URL prefix /api/v1 with additive-only changes",
            reason: "Simple and explicit for external integrators",
          },
          {
            label: "Unversioned internal-style routes",
            reason: "Only safe when you control all callers",
          },
        ],
        recommended: 0,
      },
      {
        id: "error_format",
        question: "Which error payload contract should callers receive?",
        options: [
          {
            label: "Consistent JSON { code, message, requestId }",
            reason: "Predictable client error handling & support",
          },
          {
            label: "Minimal { error } string",
            reason: "Matches lightweight internal endpoints",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp, rateLimiter ? ["src/lib/ratelimit.*"] : []),
    nonGoals: [
      "No GraphQL schema or public SDK generation",
      "No developer portal / API key billing tiers",
    ],
  };
}

function buildGeneralForks(fp: RepoFingerprint): ForkResult {
  const tenantCol = fp.tenantColumns[0];
  const authProvider = fp.auth[0];

  return {
    forks: [
      {
        id: "access_scope",
        question: tenantCol
          ? `Should this feature enforce ${tenantCol} scoping and role checks?`
          : "Who is allowed to access and mutate this feature?",
        options: [
          {
            label: tenantCol
              ? `Strictly scoped to ${tenantCol} for authenticated users`
              : authProvider
                ? `Authenticated ${authProvider} users only`
                : "Authenticated users scoped to own records",
            reason: "Safest default against cross-user access",
          },
          {
            label: "ADMIN/OWNER roles only",
            reason: "Best for configuration or destructive actions",
          },
          {
            label: "Publicly readable, authenticated writes",
            reason: "For intentionally shareable resources",
          },
        ],
        recommended: 0,
      },
      {
        id: "failure_mode",
        question: "How should partial failures or invalid states be handled?",
        options: [
          {
            label: "Fail fast with atomic transaction and typed error",
            reason: fp.orm
              ? `Prevents half-written state in ${fp.orm.name}`
              : "Keeps data consistent without hidden retries",
          },
          {
            label: "Persist primary record, surface retryable warning",
            reason: "Better when downstream side effects are flaky",
          },
        ],
        recommended: 0,
      },
      {
        id: "backward_compat",
        question: "Do existing records or callers need backward compatibility?",
        options: [
          {
            label: "Additive changes with safe defaults for old rows",
            reason: "Zero-downtime rollout without blocking deploys",
          },
          {
            label: "Backfill existing records in one migration",
            reason: "Clean non-null invariants from day one",
          },
          {
            label: "New feature only — no legacy records affected",
            reason: "Fastest implementation path",
          },
        ],
        recommended: 0,
      },
    ],
    likelyFiles: inferLikelyFiles(fp),
    nonGoals: [
      "No unrelated schema refactoring",
      "No speculative admin UI beyond core task",
    ],
  };
}

export function runOfflineForkEngine(
  task: string,
  fingerprint: RepoFingerprint,
  fallbackReason?: string,
): ForkAnalysis {
  const archetype = detectArchetype(task);
  let raw: ForkResult;

  switch (archetype) {
    case "invites":
      raw = buildInvitesForks(fingerprint);
      break;
    case "auth":
      raw = buildAuthForks(fingerprint);
      break;
    case "billing":
      raw = buildBillingForks(fingerprint);
      break;
    case "delete":
      raw = buildDeleteForks(fingerprint);
      break;
    case "webhooks":
      raw = buildWebhooksForks(fingerprint);
      break;
    case "upload":
      raw = buildUploadForks(fingerprint);
      break;
    case "export":
      raw = buildExportForks(fingerprint);
      break;
    case "email":
      raw = buildEmailForks(fingerprint);
      break;
    case "search":
      raw = buildSearchForks(fingerprint);
      break;
    case "public-api":
      raw = buildPublicApiForks(fingerprint);
      break;
    default:
      raw = buildGeneralForks(fingerprint);
      break;
  }

  const validated = validateForkResult(raw);

  return {
    ...validated,
    engine: "offline",
    archetype,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}
