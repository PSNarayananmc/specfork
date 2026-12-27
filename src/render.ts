import type {
  ForkAnalysis,
  RepoFingerprint,
  SpecContract,
} from "./types.js";

function shortenLabel(question: string): string {
  const cleaned = question.replace(/\?+$/, "").trim();
  const prefixes = [
    /^how should (?:we |the app |the system )?/i,
    /^what should happen (?:when |if )?/i,
    /^what happens (?:when |if )?/i,
    /^should (?:we |the app |the system )?/i,
    /^who (?:is allowed to |can |may )/i,
    /^which /i,
    /^do /i,
  ];
  let result = cleaned;
  for (const prefix of prefixes) {
    if (prefix.test(result)) {
      result = result.replace(prefix, "").trim();
      break;
    }
  }
  if (!result) return cleaned;
  const capitalized = result.charAt(0).toUpperCase() + result.slice(1);
  return capitalized.length > 64 ? `${capitalized.slice(0, 61)}...` : capitalized;
}

export function renderDecisionContract(contract: SpecContract): string {
  const titleTask = contract.task.split("\n")[0]?.trim() || contract.task;
  const shortTitle =
    titleTask.length > 80 ? `${titleTask.slice(0, 77)}...` : titleTask;

  const lines: string[] = [
    `# Decision Contract: ${shortTitle}`,
    "",
    `**Stack Context:** ${contract.stackSummary}`,
    "",
    "## Locked Decisions",
  ];

  for (const decision of contract.decisions) {
    const label = shortenLabel(decision.question);
    const metaParts: string[] = [];
    if (decision.custom) {
      metaParts.push("custom");
    } else if (decision.recommended) {
      metaParts.push("recommended");
    }
    if (decision.reason) {
      metaParts.push(decision.reason);
    }
    const suffix = metaParts.length > 0 ? ` (${metaParts.join(" — ")})` : "";
    lines.push(`- **${label}:** ${decision.choice}${suffix}`);
  }

  if (contract.nonGoals.length > 0) {
    lines.push("", "## Explicit Non-Goals");
    for (const nonGoal of contract.nonGoals.slice(0, 3)) {
      lines.push(`- ${nonGoal}`);
    }
  }

  lines.push(
    "",
    "---",
    "_Implement strictly per these decisions. If a new fork appears, stop and ask before guessing._",
  );

  return lines.join("\n");
}

export function renderForksMarkdown(
  task: string,
  fingerprint: RepoFingerprint,
  analysis: ForkAnalysis,
): string {
  const lines: string[] = [
    `# Missing Decisions: ${task}`,
    "",
    `**Stack Context:** ${fingerprint.compactSummary}`,
    `**Engine:** ${analysis.engine}${analysis.archetype ? ` (${analysis.archetype})` : ""}`,
  ];

  if (analysis.fallbackReason) {
    lines.push(`**Note:** Fell back to offline engine (${analysis.fallbackReason})`);
  }

  lines.push("");

  analysis.forks.forEach((fork, idx) => {
    lines.push(`### ${idx + 1}. ${fork.question}`);
    fork.options.forEach((opt, optIdx) => {
      const letter = String.fromCharCode(65 + optIdx);
      const rec = optIdx === fork.recommended ? " *(recommended)*" : "";
      const reason = opt.reason ? ` — ${opt.reason}` : "";
      lines.push(`- **${letter}.** ${opt.label}${rec}${reason}`);
    });
    lines.push("");
  });

  if (analysis.nonGoals.length > 0) {
    lines.push("## Suggested Non-Goals");
    for (const nonGoal of analysis.nonGoals) {
      lines.push(`- ${nonGoal}`);
    }
  }

  return lines.join("\n").trimEnd();
}
