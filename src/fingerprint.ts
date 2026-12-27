import fs from "node:fs";
import path from "node:path";
import type { OrmInfo, RepoFingerprint } from "./types.js";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".turbo",
  "coverage",
  "venv",
  ".venv",
  "__pycache__",
  ".specs",
  "vendor",
  "target",
]);

const TENANT_COLUMN_CANDIDATES = [
  "orgId",
  "org_id",
  "organizationId",
  "organization_id",
  "tenantId",
  "tenant_id",
  "workspaceId",
  "workspace_id",
  "teamId",
  "team_id",
  "accountId",
  "account_id",
];

function safeReadText(filePath: string, maxBytes = 256_000): string | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    if (stat.size > maxBytes) {
      const fd = fs.openSync(filePath, "r");
      try {
        const buffer = Buffer.alloc(maxBytes);
        const bytesRead = fs.readSync(fd, buffer, 0, maxBytes, 0);
        return buffer.toString("utf8", 0, bytesRead);
      } finally {
        fs.closeSync(fd);
      }
    }
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function readPackageJson(cwd: string): Record<string, string> {
  const raw = safeReadText(path.join(cwd, "package.json"));
  if (!raw) return {};
  try {
    const pkg = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    };
  } catch {
    return {};
  }
}

function listTopLevelDirs(cwd: string): string[] {
  try {
    return fs
      .readdirSync(cwd, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !IGNORED_DIRS.has(entry.name))
      .map((entry) => entry.name)
      .sort()
      .slice(0, 20);
  } catch {
    return [];
  }
}

function findFilesByPredicate(
  cwd: string,
  predicate: (relPath: string, fileName: string) => boolean,
  maxDepth = 3,
  maxResults = 12,
): string[] {
  const results: string[] = [];

  function walk(dir: string, depth: number): void {
    if (depth > maxDepth || results.length >= maxResults) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= maxResults) return;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        const rel = path.relative(cwd, fullPath).replace(/\\/g, "/");
        if (predicate(rel, entry.name)) {
          results.push(rel);
        }
      }
    }
  }

  walk(cwd, 0);
  return results;
}

function unique(items: string[]): string[] {
  return [...new Set(items)];
}

function detectTenantColumns(text: string): string[] {
  const found: string[] = [];
  for (const candidate of TENANT_COLUMN_CANDIDATES) {
    const re = new RegExp(`\\b${candidate}\\b`);
    if (re.test(text)) {
      found.push(candidate);
    }
  }
  return unique(found);
}

function parsePrismaSchema(cwd: string): OrmInfo | undefined {
  const candidates = ["prisma/schema.prisma", "schema.prisma"];
  let schemaPath = candidates.find((c) => fs.existsSync(path.join(cwd, c)));
  if (!schemaPath) {
    const found = findFilesByPredicate(
      cwd,
      (_rel, name) => name === "schema.prisma",
      3,
      1,
    );
    schemaPath = found[0];
  }
  if (!schemaPath) return undefined;

  const content = safeReadText(path.join(cwd, schemaPath));
  if (!content) return { name: "Prisma", schemaPath, models: [], tenantColumns: [] };

  const models: string[] = [];
  const modelRe = /^\s*model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/gm;
  let match: RegExpExecArray | null;
  while ((match = modelRe.exec(content)) !== null) {
    if (match[1]) models.push(match[1]);
  }

  return {
    name: "Prisma",
    schemaPath,
    models: unique(models).slice(0, 30),
    tenantColumns: detectTenantColumns(content),
  };
}

function parseDrizzleSchema(cwd: string): OrmInfo | undefined {
  const files = findFilesByPredicate(
    cwd,
    (rel, name) =>
      /\.(ts|js|mjs|cjs)$/.test(name) &&
      (rel.includes("schema") || rel.includes("db/")),
    3,
    8,
  );

  const models: string[] = [];
  const tenantCols: string[] = [];
  let matchedPath: string | undefined;

  const tableRe =
    /(?:pgTable|sqliteTable|mysqlTable)\s*\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g;

  for (const rel of files) {
    const content = safeReadText(path.join(cwd, rel));
    if (!content || !/(?:pgTable|sqliteTable|mysqlTable)\s*\(/.test(content)) {
      continue;
    }
    if (!matchedPath) matchedPath = rel;
    let match: RegExpExecArray | null;
    tableRe.lastIndex = 0;
    while ((match = tableRe.exec(content)) !== null) {
      if (match[1]) models.push(match[1]);
    }
    tenantCols.push(...detectTenantColumns(content));
  }

  if (!matchedPath) return undefined;
  return {
    name: "Drizzle",
    schemaPath: matchedPath,
    models: unique(models).slice(0, 30),
    tenantColumns: unique(tenantCols),
  };
}

function parseSqlSchema(cwd: string): OrmInfo | undefined {
  const sqlFiles = findFilesByPredicate(
    cwd,
    (_rel, name) => name.endsWith(".sql"),
    3,
    10,
  );
  if (sqlFiles.length === 0) return undefined;

  const models: string[] = [];
  const tenantCols: string[] = [];
  const createTableRe =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:["`[]?[A-Za-z_][A-Za-z0-9_]*["`\]]?\.)?["`[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?/gi;

  for (const rel of sqlFiles) {
    const content = safeReadText(path.join(cwd, rel));
    if (!content) continue;
    let match: RegExpExecArray | null;
    createTableRe.lastIndex = 0;
    while ((match = createTableRe.exec(content)) !== null) {
      if (match[1]) models.push(match[1]);
    }
    tenantCols.push(...detectTenantColumns(content));
  }

  return {
    name: "SQL",
    schemaPath: sqlFiles[0],
    models: unique(models).slice(0, 30),
    tenantColumns: unique(tenantCols),
  };
}

function hasAnyDep(deps: Record<string, string>, names: string[]): boolean {
  return names.some((name) => name in deps);
}

function readPythonDeps(cwd: string): string {
  const parts: string[] = [];
  for (const file of ["pyproject.toml", "requirements.txt", "requirements-dev.txt", "Pipfile"]) {
    const content = safeReadText(path.join(cwd, file));
    if (content) parts.push(content.toLowerCase());
  }
  return parts.join("\n");
}

function readGoMod(cwd: string): string {
  return (safeReadText(path.join(cwd, "go.mod")) ?? "").toLowerCase();
}

function buildCompactSummary(fp: Omit<RepoFingerprint, "compactSummary">): string {
  const parts: string[] = [];

  if (fp.frameworks.length > 0) {
    parts.push(fp.frameworks.slice(0, 2).join(" + "));
  } else if (fp.languages.length > 0) {
    parts.push(fp.languages.slice(0, 2).join(" / "));
  } else {
    parts.push("Generic repo");
  }

  if (fp.orm) {
    const tenantSuffix =
      fp.tenantColumns.length > 0
        ? ` (multi-tenant: ${fp.tenantColumns[0]})`
        : "";
    parts.push(`${fp.orm.name}${tenantSuffix}`);
  }

  if (fp.auth.length > 0) parts.push(fp.auth[0]!);
  if (fp.payments.length > 0) parts.push(fp.payments[0]!);
  if (fp.email.length > 0) parts.push(fp.email[0]!);
  if (fp.storage.length > 0) parts.push(fp.storage[0]!);
  if (fp.queues.length > 0) parts.push(fp.queues[0]!);
  if (fp.rateLimiting.length > 0) parts.push(fp.rateLimiting[0]!);

  return parts.join(" · ");
}

export function fingerprintRepo(cwd: string = process.cwd()): RepoFingerprint {
  const rootName = path.basename(path.resolve(cwd));
  const topLevelDirs = listTopLevelDirs(cwd);
  const deps = readPackageJson(cwd);
  const pyDeps = readPythonDeps(cwd);
  const goMod = readGoMod(cwd);

  const languages: string[] = [];
  if (
    fs.existsSync(path.join(cwd, "tsconfig.json")) ||
    "typescript" in deps
  ) {
    languages.push("TypeScript");
  } else if (fs.existsSync(path.join(cwd, "package.json"))) {
    languages.push("JavaScript");
  }
  if (pyDeps) languages.push("Python");
  if (goMod) languages.push("Go");

  const frameworks: string[] = [];
  if ("next" in deps) {
    const hasAppRouter =
      fs.existsSync(path.join(cwd, "app")) ||
      fs.existsSync(path.join(cwd, "src", "app"));
    const hasPagesRouter =
      fs.existsSync(path.join(cwd, "pages")) ||
      fs.existsSync(path.join(cwd, "src", "pages"));
    if (hasAppRouter) {
      frameworks.push("Next.js App Router");
    } else if (hasPagesRouter) {
      frameworks.push("Next.js Pages");
    } else {
      frameworks.push("Next.js");
    }
  }
  if ("express" in deps) frameworks.push("Express");
  if ("fastify" in deps) frameworks.push("Fastify");
  if ("hono" in deps) frameworks.push("Hono");
  if (/\bfastapi\b/.test(pyDeps)) frameworks.push("FastAPI");
  if (/\bdjango\b/.test(pyDeps)) frameworks.push("Django");
  if (goMod) {
    if (goMod.includes("github.com/gin-gonic/gin")) {
      frameworks.push("Go Gin");
    } else if (goMod.includes("github.com/go-chi/chi")) {
      frameworks.push("Go Chi");
    } else {
      frameworks.push("Go net/http");
    }
  }

  // ORM / DB detection
  const orm =
    parsePrismaSchema(cwd) ??
    parseDrizzleSchema(cwd) ??
    parseSqlSchema(cwd) ??
    (hasAnyDep(deps, ["prisma", "@prisma/client"])
      ? { name: "Prisma", models: [], tenantColumns: [] }
      : hasAnyDep(deps, ["drizzle-orm"])
        ? { name: "Drizzle", models: [], tenantColumns: [] }
        : /\bsqlalchemy\b/.test(pyDeps)
          ? { name: "SQLAlchemy", models: [], tenantColumns: [] }
          : undefined);

  // Auth
  const auth: string[] = [];
  if (hasAnyDep(deps, ["next-auth", "@auth/core", "@auth/prisma-adapter"])) {
    auth.push("NextAuth");
  }
  if (hasAnyDep(deps, ["@clerk/nextjs", "@clerk/express", "@clerk/backend"])) {
    auth.push("Clerk");
  }
  if (hasAnyDep(deps, ["@supabase/ssr", "@supabase/supabase-js", "@supabase/auth-helpers-nextjs"])) {
    auth.push("Supabase Auth");
  }
  if ("better-auth" in deps) auth.push("Better Auth");
  if ("lucia" in deps) auth.push("Lucia");
  if (
    hasAnyDep(deps, ["jsonwebtoken", "jose"]) ||
    /\b(?:pyjwt|python-jose)\b/.test(pyDeps)
  ) {
    auth.push("JWT");
  }

  // Payments
  const payments: string[] = [];
  if ("stripe" in deps || /\bstripe\b/.test(pyDeps)) payments.push("Stripe");
  if (hasAnyDep(deps, ["@lemonsqueezy/lemonsqueezy.js"])) payments.push("LemonSqueezy");
  if (hasAnyDep(deps, ["@paddle/paddle-node-sdk", "@paddle/paddle-js"])) {
    payments.push("Paddle");
  }

  // Email
  const email: string[] = [];
  if ("resend" in deps || /\bresend\b/.test(pyDeps)) email.push("Resend");
  if (hasAnyDep(deps, ["@sendgrid/mail"]) || /\bsendgrid\b/.test(pyDeps)) {
    email.push("SendGrid");
  }
  if ("postmark" in deps) email.push("Postmark");
  if ("nodemailer" in deps) email.push("Nodemailer");

  // Storage
  const storage: string[] = [];
  if (hasAnyDep(deps, ["@aws-sdk/client-s3", "aws-sdk"]) || /\bboto3\b/.test(pyDeps)) {
    storage.push("S3");
  }
  if (hasAnyDep(deps, ["@cloudflare/workers-types"]) && !storage.includes("S3")) {
    storage.push("R2");
  }
  if (hasAnyDep(deps, ["uploadthing", "@uploadthing/react"])) {
    storage.push("Uploadthing");
  }

  // Queues / background jobs
  const queues: string[] = [];
  if ("bullmq" in deps) queues.push("BullMQ");
  if ("inngest" in deps) queues.push("Inngest");
  if (hasAnyDep(deps, ["@trigger.dev/sdk", "trigger.dev"])) {
    queues.push("Trigger.dev");
  }
  if (/\bcelery\b/.test(pyDeps)) queues.push("Celery");

  // Rate limiting
  const rateLimiting: string[] = [];
  if (hasAnyDep(deps, ["@upstash/ratelimit", "@upstash/redis"])) {
    rateLimiting.push("Upstash");
  }

  const tenantColumns = unique(orm?.tenantColumns ?? []);
  const multiTenant = tenantColumns.length > 0;

  const base: Omit<RepoFingerprint, "compactSummary"> = {
    rootName,
    languages: unique(languages),
    frameworks: unique(frameworks),
    ...(orm ? { orm } : {}),
    auth: unique(auth),
    payments: unique(payments),
    email: unique(email),
    storage: unique(storage),
    queues: unique(queues),
    rateLimiting: unique(rateLimiting),
    multiTenant,
    tenantColumns,
    topLevelDirs,
  };

  return {
    ...base,
    compactSummary: buildCompactSummary(base),
  };
}
