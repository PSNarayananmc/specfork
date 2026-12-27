import fs from "node:fs";
import path from "node:path";
import type { SavedSpecEntry } from "./types.js";

const LEADING_VERBS = new Set([
  "add",
  "build",
  "create",
  "implement",
  "support",
  "enable",
  "make",
  "write",
]);

export function slugifyTask(task: string): string {
  const firstLine = task.split(/[—\n]/)[0] ?? task;
  const cleaned = firstLine
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim();

  let parts = cleaned.split(/[\s-]+/).filter(Boolean);
  if (parts.length > 2 && LEADING_VERBS.has(parts[0]!)) {
    parts = parts.slice(1);
  }
  const slug = parts.slice(0, 6).join("-").slice(0, 48).replace(/-+$/, "");
  return slug || "decision-contract";
}

export function getSpecsDir(cwd: string): string {
  return path.join(cwd, ".specs");
}

export function resolveSpecPath(
  cwd: string,
  slug: string,
  customOutPath?: string,
): string {
  if (customOutPath) {
    return path.resolve(cwd, customOutPath);
  }
  return path.join(getSpecsDir(cwd), `${slug}.md`);
}

export function saveSpecMarkdown(
  cwd: string,
  slug: string,
  markdown: string,
  customOutPath?: string,
): string {
  const targetPath = resolveSpecPath(cwd, slug, customOutPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, markdown.endsWith("\n") ? markdown : `${markdown}\n`, "utf8");
  return targetPath;
}

export function listSavedSpecs(cwd: string): SavedSpecEntry[] {
  const specsDir = getSpecsDir(cwd);
  if (!fs.existsSync(specsDir)) {
    return [];
  }

  const entries: SavedSpecEntry[] = [];
  for (const name of fs.readdirSync(specsDir)) {
    if (!name.endsWith(".md")) continue;
    const fullPath = path.join(specsDir, name);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) continue;

    const firstLines = fs.readFileSync(fullPath, "utf8").split("\n").slice(0, 5);
    const heading = firstLines.find((line) => line.startsWith("# "));
    const title = heading
      ? heading.replace(/^#\s*(?:Decision Contract:\s*)?/, "").trim()
      : name.replace(/\.md$/, "");

    entries.push({
      slug: name.replace(/\.md$/, ""),
      path: fullPath,
      title,
      updatedAt: stat.mtime.toISOString(),
    });
  }

  return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
