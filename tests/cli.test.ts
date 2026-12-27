import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const binPath = path.resolve(import.meta.dirname, "../dist/cli.js");
const nextFixture = path.resolve(import.meta.dirname, "fixtures/nextjs-prisma");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "specfork-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("CLI integration", () => {
  it("runs `specfork fingerprint --json` on Next.js fixture", () => {
    const out = execFileSync(process.execPath, [binPath, "fingerprint", "--json"], {
      cwd: nextFixture,
      encoding: "utf8",
    });
    const parsed = JSON.parse(out) as { frameworks: string[]; multiTenant: boolean };
    expect(parsed.frameworks).toContain("Next.js App Router");
    expect(parsed.multiTenant).toBe(true);
  });

  it("runs `--non-interactive --offline --json` and emits valid forks", () => {
    const out = execFileSync(
      process.execPath,
      [binPath, "Add team member invites", "--non-interactive", "--offline", "--json"],
      {
        cwd: nextFixture,
        encoding: "utf8",
      },
    );
    const parsed = JSON.parse(out) as {
      analysis: { engine: string; archetype: string; forks: unknown[] };
    };
    expect(parsed.analysis.engine).toBe("offline");
    expect(parsed.analysis.archetype).toBe("invites");
    expect(parsed.analysis.forks.length).toBe(4);
  });

  it("runs `--accept-recommended --stdout --no-save` cleanly", () => {
    const out = execFileSync(
      process.execPath,
      [binPath, "Add team member invites", "--offline", "--accept-recommended", "--stdout", "--no-save"],
      {
        cwd: nextFixture,
        encoding: "utf8",
      },
    );
    expect(out).toContain("# Decision Contract: Add team member invites");
    expect(out).toContain("Next.js App Router");
    expect(out).toContain("Membership");
  });

  it("saves a spec contract to .specs/ and lists it with `specfork list`", () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ dependencies: { express: "^5.0.0" } }),
    );

    execFileSync(
      process.execPath,
      [binPath, "Add CSV export for reports", "--offline", "--accept-recommended"],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );

    const specPath = path.join(dir, ".specs", "csv-export-for-reports.md");
    expect(fs.existsSync(specPath)).toBe(true);

    const listOut = execFileSync(process.execPath, [binPath, "list"], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(listOut).toContain("csv-export-for-reports");
  });

  it("accepts a local markdown ticket file", () => {
    const dir = makeTempDir();
    const ticketPath = path.join(dir, "ticket.md");
    fs.writeFileSync(ticketPath, "# Add webhook signature checks\n\nVerify HMAC headers.\n");

    const out = execFileSync(
      process.execPath,
      [binPath, "./ticket.md", "--non-interactive", "--offline", "--json"],
      {
        cwd: dir,
        encoding: "utf8",
      },
    );
    const parsed = JSON.parse(out) as {
      source: string;
      analysis: { archetype: string };
    };
    expect(parsed.source).toBe("file");
    expect(parsed.analysis.archetype).toBe("webhooks");
  });

  it("starts MCP stdio server and responds to initialize + tools/list", async () => {
    const response = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [binPath, "mcp"], {
        cwd: nextFixture,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      const timeout = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`MCP smoke test timed out. stderr=${stderr}`));
      }, 8000);

      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });

      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
        if (stdout.includes("save_decision_spec")) {
          clearTimeout(timeout);
          child.kill("SIGTERM");
          resolve(stdout);
        }
      });

      child.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      const initMsg = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      });
      const initializedNotif = JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      });
      const listToolsMsg = JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      });

      child.stdin.write(`${initMsg}\n`);
      setTimeout(() => {
        child.stdin.write(`${initializedNotif}\n`);
        child.stdin.write(`${listToolsMsg}\n`);
      }, 150);
    });

    expect(response).toContain("get_repo_fingerprint");
    expect(response).toContain("analyze_task_forks");
    expect(response).toContain("save_decision_spec");
  });
});
