import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { fingerprintRepo } from "./fingerprint.js";
import { analyzeTaskForks } from "./forks/index.js";
import { renderDecisionContract } from "./render.js";
import { saveSpecMarkdown, slugifyTask } from "./storage.js";
import type { LockedDecision, SpecContract } from "./types.js";

export function createSpecforkMcpServer(cwd: string = process.cwd()): McpServer {
  const server = new McpServer({
    name: "specfork",
    version: "0.1.0",
  });

  server.tool(
    "get_repo_fingerprint",
    "Inspect the current repository and return a compact JSON stack, ORM/model, tenant, and SaaS integration fingerprint (zero raw source code).",
    {
      directory: z
        .string()
        .optional()
        .describe("Optional repo directory path (defaults to current working directory)."),
    },
    async ({ directory }) => {
      const targetDir = directory ?? cwd;
      const fp = fingerprintRepo(targetDir);
      return {
        content: [{ type: "text", text: JSON.stringify(fp, null, 2) }],
      };
    },
  );

  server.tool(
    "analyze_task_forks",
    "Given a task string, identify the 3–5 highest-leverage missing edge-case decisions grounded in the repo fingerprint. Works offline with zero API keys.",
    {
      task: z.string().min(1).describe("The feature or bug task description."),
      mode: z
        .enum(["auto", "offline", "openai", "anthropic", "gemini", "ollama"])
        .optional()
        .describe("Engine mode (default: auto, falls back gracefully to offline)."),
      model: z.string().optional().describe("Optional model override for BYOK LLM mode."),
      directory: z
        .string()
        .optional()
        .describe("Optional repo directory path (defaults to current working directory)."),
    },
    async ({ task, mode, model, directory }) => {
      const targetDir = directory ?? cwd;
      const fp = fingerprintRepo(targetDir);
      const analysis = await analyzeTaskForks(task, fp, {
        offline: mode === "offline",
        provider: mode === "offline" ? "offline" : mode,
        model,
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                task,
                stackSummary: fp.compactSummary,
                ...analysis,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    "save_decision_spec",
    "Validate and save a locked 12-line Decision Contract to .specs/<slug>.md and return its path and Markdown.",
    {
      task: z.string().min(1).describe("The feature or bug task description."),
      decisions: z
        .array(
          z.object({
            id: z.string().min(1),
            question: z.string().min(1),
            choice: z.string().min(1),
            reason: z.string().optional(),
            recommended: z.boolean().optional(),
            custom: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(5),
      nonGoals: z.array(z.string().min(1)).max(3).optional(),
      outPath: z.string().optional().describe("Optional custom output path."),
      directory: z
        .string()
        .optional()
        .describe("Optional repo directory path (defaults to current working directory)."),
    },
    async ({ task, decisions, nonGoals, outPath, directory }) => {
      const targetDir = directory ?? cwd;
      const fp = fingerprintRepo(targetDir);
      const slug = slugifyTask(task);
      const contract: SpecContract = {
        task,
        slug,
        stackSummary: fp.compactSummary,
        decisions: decisions as LockedDecision[],
        nonGoals: nonGoals ?? [],
        createdAt: new Date().toISOString(),
      };
      const markdown = renderDecisionContract(contract);
      const savedPath = saveSpecMarkdown(targetDir, slug, markdown, outPath);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ path: savedPath, markdown }, null, 2),
          },
        ],
      };
    },
  );

  return server;
}

export async function startMcpServer(cwd: string = process.cwd()): Promise<void> {
  const server = createSpecforkMcpServer(cwd);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
