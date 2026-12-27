import * as p from "@clack/prompts";
import { Command } from "commander";
import pc from "picocolors";
import { copyToClipboard } from "./clipboard.js";
import { fingerprintRepo } from "./fingerprint.js";
import { analyzeTaskForks } from "./forks/index.js";
import { resolveTaskInput } from "./input.js";
import { startMcpServer } from "./mcp.js";
import { renderDecisionContract, renderForksMarkdown } from "./render.js";
import { listSavedSpecs, saveSpecMarkdown, slugifyTask } from "./storage.js";
import type {
  ForkAnalysis,
  LockedDecision,
  ProviderName,
  RepoFingerprint,
  SpecContract,
} from "./types.js";

const VALID_PROVIDERS = new Set<ProviderName>([
  "auto",
  "openai",
  "anthropic",
  "gemini",
  "ollama",
  "offline",
]);

const CUSTOM_VALUE = "__SPECFORK_CUSTOM__";
const SKIP_VALUE = "__SPECFORK_SKIP__";

interface TaskCommandOptions {
  offline?: boolean;
  provider?: string;
  model?: string;
  nonInteractive?: boolean;
  acceptRecommended?: boolean;
  json?: boolean;
  out?: string;
  save?: boolean; // commander --no-save sets this to false
  stdout?: boolean;
}

function buildRecommendedDecisions(analysis: ForkAnalysis): LockedDecision[] {
  return analysis.forks.map((fork) => {
    const rec = fork.options[fork.recommended] ?? fork.options[0]!;
    return {
      id: fork.id,
      question: fork.question,
      choice: rec.label,
      reason: rec.reason,
      recommended: true,
    };
  });
}

async function promptForDecisions(
  task: string,
  fingerprint: RepoFingerprint,
  analysis: ForkAnalysis,
): Promise<LockedDecision[] | null> {
  p.intro(pc.bgMagenta(pc.black(" specfork ")));
  p.note(
    `${pc.bold("Task:")} ${task}\n${pc.bold("Stack:")} ${fingerprint.compactSummary}\n${pc.bold("Engine:")} ${analysis.engine}${analysis.archetype ? ` (${analysis.archetype})` : ""}`,
    "Pre-Code Decision Gate",
  );

  if (analysis.fallbackReason) {
    p.log.warn(`LLM unavailable (${analysis.fallbackReason}). Using offline engine.`);
  }

  const decisions: LockedDecision[] = [];

  for (let i = 0; i < analysis.forks.length; i++) {
    const fork = analysis.forks[i]!;
    const options = [
      ...fork.options.map((opt, idx) => ({
        value: String(idx),
        label:
          idx === fork.recommended
            ? `${opt.label} ${pc.green("(recommended)")}`
            : opt.label,
        hint: opt.reason,
      })),
      { value: CUSTOM_VALUE, label: "Other... (enter custom decision)" },
      { value: SKIP_VALUE, label: pc.dim("Skip / decide later") },
    ];

    const selection = await p.select({
      message: `${pc.cyan(`[${i + 1}/${analysis.forks.length}]`)} ${fork.question}`,
      options,
      initialValue: String(fork.recommended),
    });

    if (p.isCancel(selection)) {
      p.cancel("Spec gate cancelled. No file saved.");
      return null;
    }

    if (selection === SKIP_VALUE) {
      continue;
    }

    if (selection === CUSTOM_VALUE) {
      const customText = await p.text({
        message: "Enter your decision:",
        placeholder: "e.g., Block invites above 10 seats on free plan",
        validate: (val) => (val?.trim() ? undefined : "Decision cannot be empty"),
      });
      if (p.isCancel(customText)) {
        p.cancel("Spec gate cancelled. No file saved.");
        return null;
      }
      decisions.push({
        id: fork.id,
        question: fork.question,
        choice: customText.trim(),
        custom: true,
      });
      continue;
    }

    const idx = Number(selection);
    const chosen = fork.options[idx] ?? fork.options[0]!;
    decisions.push({
      id: fork.id,
      question: fork.question,
      choice: chosen.label,
      reason: chosen.reason,
      recommended: idx === fork.recommended,
    });
  }

  return decisions;
}

async function runTaskCommand(
  rawTask: string,
  options: TaskCommandOptions,
): Promise<void> {
  const cwd = process.cwd();
  const providerRaw = (options.provider ?? "auto").toLowerCase() as ProviderName;
  if (!VALID_PROVIDERS.has(providerRaw)) {
    console.error(
      pc.red(
        `Invalid provider "${options.provider}". Expected one of: auto, openai, anthropic, gemini, ollama.`,
      ),
    );
    process.exitCode = 1;
    return;
  }

  let resolved;
  try {
    resolved = resolveTaskInput(rawTask, cwd);
  } catch (err) {
    console.error(pc.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
    return;
  }

  const fingerprint = fingerprintRepo(cwd);
  const analysis = await analyzeTaskForks(resolved.task, fingerprint, {
    offline: Boolean(options.offline),
    provider: providerRaw,
    model: options.model,
  });

  // Case 1: --non-interactive without --accept-recommended -> emit forks only
  if (options.nonInteractive && !options.acceptRecommended) {
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            task: resolved.task,
            source: resolved.source,
            fingerprint,
            analysis,
          },
          null,
          2,
        ),
      );
      return;
    }
    console.log(renderForksMarkdown(resolved.task, fingerprint, analysis));
    return;
  }

  // Case 2: Lock decisions (auto-recommended or interactive)
  let decisions: LockedDecision[] | null;
  if (options.acceptRecommended || !process.stdin.isTTY) {
    if (!options.acceptRecommended && !options.nonInteractive) {
      // Non-TTY without explicit flag: fall back to emitting forks cleanly
      if (options.json) {
        console.log(
          JSON.stringify(
            {
              task: resolved.task,
              source: resolved.source,
              fingerprint,
              analysis,
            },
            null,
            2,
          ),
        );
        return;
      }
      console.log(renderForksMarkdown(resolved.task, fingerprint, analysis));
      return;
    }
    decisions = buildRecommendedDecisions(analysis);
  } else {
    decisions = await promptForDecisions(resolved.task, fingerprint, analysis);
    if (decisions === null) {
      process.exitCode = 130;
      return;
    }
  }

  const slug = slugifyTask(resolved.task);
  const contract: SpecContract = {
    task: resolved.task,
    slug,
    stackSummary: fingerprint.compactSummary,
    decisions,
    nonGoals: analysis.nonGoals,
    likelyFiles: analysis.likelyFiles,
    engine: analysis.engine,
    createdAt: new Date().toISOString(),
  };

  const markdown = renderDecisionContract(contract);
  const shouldSave = options.save !== false && !options.stdout;
  let savedPath: string | undefined;
  if (shouldSave) {
    savedPath = saveSpecMarkdown(cwd, slug, markdown, options.out);
  }

  const copied = options.stdout ? false : copyToClipboard(markdown);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          contract,
          path: savedPath,
          copied,
          markdown,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (options.stdout) {
    console.log(markdown);
    return;
  }

  if (!options.acceptRecommended && process.stdin.isTTY) {
    const statusParts: string[] = [];
    if (savedPath) statusParts.push(`Saved to ${savedPath}`);
    if (copied) statusParts.push("Copied to clipboard");
    p.outro(statusParts.length > 0 ? pc.green(statusParts.join(" · ")) : pc.green("Contract locked"));
  } else {
    if (savedPath) {
      console.error(pc.dim(`Saved: ${savedPath}${copied ? " (copied to clipboard)" : ""}`));
    }
  }

  console.log(`\n${markdown}\n`);
}

function runFingerprintCommand(options: { json?: boolean }): void {
  const fp = fingerprintRepo(process.cwd());
  if (options.json) {
    console.log(JSON.stringify(fp, null, 2));
    return;
  }
  console.log(pc.bold("Repo Fingerprint"));
  console.log(`  ${pc.cyan("Summary:")} ${fp.compactSummary}`);
  if (fp.languages.length > 0) {
    console.log(`  ${pc.cyan("Languages:")} ${fp.languages.join(", ")}`);
  }
  if (fp.frameworks.length > 0) {
    console.log(`  ${pc.cyan("Frameworks:")} ${fp.frameworks.join(", ")}`);
  }
  if (fp.orm) {
    const modelsPreview =
      fp.orm.models.length > 0
        ? ` (${fp.orm.models.slice(0, 8).join(", ")}${fp.orm.models.length > 8 ? ", ..." : ""})`
        : "";
    console.log(
      `  ${pc.cyan("ORM / DB:")} ${fp.orm.name}${fp.orm.schemaPath ? ` [${fp.orm.schemaPath}]` : ""}${modelsPreview}`,
    );
  }
  if (fp.tenantColumns.length > 0) {
    console.log(`  ${pc.cyan("Tenancy:")} ${fp.tenantColumns.join(", ")}`);
  }
  const integrations: Array<[string, string[]]> = [
    ["Auth", fp.auth],
    ["Payments", fp.payments],
    ["Email", fp.email],
    ["Storage", fp.storage],
    ["Queues", fp.queues],
    ["Rate Limit", fp.rateLimiting],
  ];
  for (const [label, list] of integrations) {
    if (list.length > 0) {
      console.log(`  ${pc.cyan(`${label}:`)} ${list.join(", ")}`);
    }
  }
}

function runListCommand(): void {
  const specs = listSavedSpecs(process.cwd());
  if (specs.length === 0) {
    console.log("No saved decision contracts found in .specs/");
    return;
  }
  console.log(pc.bold(`Saved Decision Contracts (${specs.length}):`));
  for (const spec of specs) {
    const date = spec.updatedAt.slice(0, 10);
    console.log(`  ${pc.cyan(spec.slug)}  ${spec.title}  ${pc.dim(date)}`);
  }
}

const program = new Command();

program
  .name("specfork")
  .description(
    "Reads your repo schema and asks ONLY the 4 missing edge-case decisions before a single line of code is written.",
  )
  .version("0.1.0");

program
  .command("fingerprint")
  .description("Inspect detected repo stack, ORM models, and integrations")
  .option("--json", "Output compact JSON fingerprint")
  .action((opts: { json?: boolean }) => {
    runFingerprintCommand({ json: Boolean(opts.json || program.opts().json) });
  });

program
  .command("list")
  .description("List saved decision contracts in .specs/")
  .action(() => {
    runListCommand();
  });

program
  .command("mcp")
  .description("Start stdio MCP server for coding agents")
  .action(async () => {
    await startMcpServer(process.cwd());
  });

program
  .argument("[task]", "Task description, local .md file path, or GitHub issue (#142 / URL)")
  .option("--offline", "Force zero-API-key offline engine")
  .option(
    "--provider <provider>",
    "Fork engine provider: auto, openai, anthropic, gemini, ollama",
    "auto",
  )
  .option("--model <name>", "Override default model for BYOK LLM provider")
  .option("--non-interactive", "Skip prompts and print forks JSON/Markdown")
  .option("--accept-recommended", "Lock all recommended options immediately")
  .option("--json", "Machine-readable JSON output")
  .option("--out <path>", "Custom output file path (default: .specs/<slug>.md)")
  .option("--no-save", "Do not write contract file to disk")
  .option("--stdout", "Emit only the Markdown contract to stdout (pipe-friendly)")
  .action(async (task: string | undefined, opts: TaskCommandOptions) => {
    if (!task) {
      program.help();
      return;
    }
    await runTaskCommand(task, opts);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(pc.red(err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
