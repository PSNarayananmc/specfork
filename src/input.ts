import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ResolvedTaskInput } from "./types.js";

const GITHUB_ISSUE_URL_RE =
  /^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/issues\/(\d+)(?:[/?#].*)?$/i;
const GITHUB_ISSUE_NUM_RE = /^#(\d+)$/;

function normalizeTaskText(raw: string): string {
  const collapsed = raw.replace(/\r\n/g, "\n").trim();
  if (!collapsed) return "";
  return collapsed.slice(0, 2000);
}

export function extractIssueTitleAndSummary(title: string, body?: string): string {
  const cleanTitle = title.trim();
  const cleanBody = (body ?? "").trim();
  if (!cleanBody) return cleanTitle;
  const snippet = cleanBody.split(/\n{2,}/)[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (!snippet) return cleanTitle;
  const combined = `${cleanTitle} — ${snippet}`;
  return combined.length > 300 ? `${combined.slice(0, 297)}...` : combined;
}

function fetchGitHubIssue(issueRef: string, cwd: string): ResolvedTaskInput {
  try {
    const stdout = execFileSync(
      "gh",
      ["issue", "view", issueRef, "--json", "title,body"],
      {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 10_000,
      },
    );
    const parsed = JSON.parse(stdout) as { title?: string; body?: string };
    const title = (parsed.title ?? "").trim();
    if (!title) {
      throw new Error(`GitHub issue ${issueRef} returned no title.`);
    }
    return {
      task: extractIssueTitleAndSummary(title, parsed.body),
      source: "github-issue",
      sourceRef: issueRef,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to fetch GitHub issue "${issueRef}" via gh CLI. Ensure \`gh\` is installed and authenticated, or pass a task string / markdown file path.\nDetails: ${message}`,
    );
  }
}

export function resolveTaskInput(
  rawInput: string,
  cwd: string = process.cwd(),
): ResolvedTaskInput {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error(
      "Task input cannot be empty. Provide a task string, a .md file path, or a GitHub issue (#123).",
    );
  }

  // GitHub issue URL or #number
  if (GITHUB_ISSUE_URL_RE.test(trimmed)) {
    return fetchGitHubIssue(trimmed, cwd);
  }
  const numMatch = trimmed.match(GITHUB_ISSUE_NUM_RE);
  if (numMatch) {
    return fetchGitHubIssue(numMatch[1]!, cwd);
  }

  // @file.md or local file path
  const isAtFile = trimmed.startsWith("@");
  const candidatePath = path.resolve(cwd, isAtFile ? trimmed.slice(1) : trimmed);
  const looksLikeFilePath =
    isAtFile ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    /\.(md|markdown|txt)$/i.test(trimmed);

  if (looksLikeFilePath && fs.existsSync(candidatePath)) {
    const stat = fs.statSync(candidatePath);
    if (!stat.isFile()) {
      throw new Error(`Path "${candidatePath}" is not a file.`);
    }
    const content = normalizeTaskText(fs.readFileSync(candidatePath, "utf8"));
    if (!content) {
      throw new Error(`Task file "${candidatePath}" is empty.`);
    }
    // Prefer first markdown heading as concise task title if single-file doc
    const firstLine = content.split("\n")[0]?.replace(/^#+\s*/, "").trim();
    const task = firstLine && content.split("\n").length > 3 ? `${firstLine} — ${content.slice(firstLine.length).replace(/\s+/g, " ").trim().slice(0, 240)}` : content;
    return {
      task: task.slice(0, 400),
      source: "file",
      sourceRef: path.relative(cwd, candidatePath) || path.basename(candidatePath),
    };
  }

  if (isAtFile) {
    throw new Error(`Task file not found: ${candidatePath}`);
  }

  return {
    task: normalizeTaskText(trimmed),
    source: "inline",
  };
}
