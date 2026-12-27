# specfork

> **Stop rewriting PRs because nobody specified edge cases.**
> `specfork` reads your codebase schema and asks **ONLY the 3–5 missing decisions** before you (or your AI agent) write a single line of code. Zero API keys required. CLI + MCP.

---

## Why `specfork`?

Give a short task to a teammate or coding agent:

> *"Add team member invites."*

Without explicit decisions, they silently guess 8–12 product edge cases:
- What if that email **already has an account** in another org?
- Do invite links **expire**, and does re-inviting rotate the old token?
- Can a `MEMBER` invite an `ADMIN`?
- If Resend fails, do we **keep the DB row** or **roll it back**?

Half of those guesses end up wrong — triggering PR rewrites, schema migrations, or wasted agent loops.

`specfork` runs in **< 20 seconds** before coding starts:
1. Fingerprints your repo offline (framework, ORM models, tenant columns, auth, email, storage, queues, rate limiting).
2. Asks **3–5 razor-sharp A/B/C forks** grounded in your actual schema.
3. Locks a crisp **12–18 line Decision Contract** to `.specs/<slug>.md` and copies it to your clipboard.

---

## Quick Start

```bash
# Zero API keys required — runs 100% offline
npx specfork "add team member invites"

# Read from a local ticket file or GitHub issue (via `gh` CLI)
npx specfork ./ticket.md
npx specfork #142

# Inspect what specfork detects in your repo
npx specfork fingerprint
```

### Example Output (`.specs/team-member-invites.md`)

```markdown
# Decision Contract: Add team member invites

**Stack Context:** Next.js App Router · Prisma (multi-tenant: orgId) · NextAuth · Resend

## Locked Decisions
- **Existing user is invited to another org:** Add Membership row and reuse account (recommended — Membership model detected in prisma/schema.prisma)
- **Invite link expiry and re-sending behave:** 7-day expiry; re-inviting rotates token (recommended — Invalidates stale links automatically)
- **Invite new members and assign roles:** Only OWNER/ADMIN; cannot invite above own role (recommended — Standard RBAC guard with NextAuth)
- **Resend fails when sending the invite:** Persist Invite row, return retryable warning (recommended — Allows manual resend if Resend is degraded)

## Explicit Non-Goals
- No bulk CSV invite import
- No SCIM / SSO auto-provisioning

---
_Implement strictly per these decisions. If a new fork appears, stop and ask before guessing._
```

---

## What It Detects (100% Offline)

- **Frameworks:** Next.js (App Router & Pages), Express, Fastify, Hono, FastAPI, Django, Go (`net/http`, Gin, Chi)
- **ORMs / DBs:** Prisma, Drizzle, raw SQL (extracts model/table names + tenant columns like `orgId`, `tenantId`, `workspaceId`)
- **Integrations:** Auth (`NextAuth`, `Clerk`, `Supabase Auth`, `Better Auth`, `Lucia`, `JWT`), Payments (`Stripe`, `LemonSqueezy`, `Paddle`), Email (`Resend`, `SendGrid`, `Postmark`, `Nodemailer`), Storage (`S3`, `R2`, `Uploadthing`), Queues (`BullMQ`, `Inngest`, `Trigger.dev`, `Celery`), Rate Limiting (`Upstash`)

### Built-in Offline Domain Archetypes (10)
`invites` · `auth` · `billing` · `delete` · `webhooks` · `upload` · `export` · `email` · `search` · `public-api` (+ a repo-aware `general` fallback).

### Optional BYOK LLM Mode
Set any of these env vars (or pass `--provider`) to generate bespoke task-specific forks. **Only the compact JSON fingerprint is ever sent — never your raw source code or schema files.** Any error/rate-limit automatically falls back to the offline engine.

- `OPENAI_API_KEY` (`--provider openai`, optional `OPENAI_BASE_URL`)
- `ANTHROPIC_API_KEY` (`--provider anthropic`)
- `GEMINI_API_KEY` (`--provider gemini`)
- `SPECFORK_OLLAMA_URL` (`--provider ollama`, default `http://localhost:11434`)

---

## CLI Reference

```bash
specfork "<task>" [options]

  --offline                          Force zero-API-key offline engine
  --provider <auto|openai|anthropic|gemini|ollama>
  --model <name>                     Override default LLM model
  --non-interactive                  Skip prompts; print forks JSON/Markdown
  --accept-recommended               Lock all recommended options immediately
  --json                             Machine-readable JSON output
  --out <path>                       Custom output path (default: .specs/<slug>.md)
  --no-save                          Do not write contract file to disk
  --stdout                           Emit only the Markdown contract (pipe-friendly)

specfork fingerprint [--json]        Inspect detected repo stack & models
specfork list                        List saved contracts in .specs/
specfork mcp                         Start stdio MCP server
```

---

## MCP Server (Cursor / Claude Code / Antigravity)

Add to your MCP config:

```json
{
  "mcpServers": {
    "specfork": {
      "command": "npx",
      "args": ["-y", "specfork", "mcp"]
    }
  }
}
```

Exposed tools:
- `get_repo_fingerprint` — returns compact repo fingerprint JSON
- `analyze_task_forks({ task, mode? })` — returns 2–5 repo-grounded forks (works offline)
- `save_decision_spec({ task, decisions, nonGoals? })` — validates & writes `.specs/<slug>.md`

---

## GitHub Action

```yaml
- uses: specfork/specfork@v0.1.0
  with:
    task: "#42"
    offline: "true"
    format: markdown
```

---

## License

MIT
