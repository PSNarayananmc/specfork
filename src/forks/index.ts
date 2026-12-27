import type {
  ForkAnalysis,
  ProviderName,
  RepoFingerprint,
} from "../types.js";
import { detectAvailableProvider, runLlmForkEngine } from "./llm-engine.js";
import { runOfflineForkEngine } from "./offline-engine.js";

export interface AnalyzeOptions {
  offline?: boolean;
  provider?: ProviderName;
  model?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export async function analyzeTaskForks(
  task: string,
  fingerprint: RepoFingerprint,
  options: AnalyzeOptions = {},
): Promise<ForkAnalysis> {
  if (options.offline || options.provider === "offline") {
    return runOfflineForkEngine(task, fingerprint);
  }

  const provider = detectAvailableProvider(
    options.provider ?? "auto",
    options.env,
  );
  if (provider === "offline") {
    return runOfflineForkEngine(task, fingerprint);
  }

  try {
    return await runLlmForkEngine(task, fingerprint, {
      provider,
      model: options.model,
      env: options.env,
      fetchImpl: options.fetchImpl,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return runOfflineForkEngine(task, fingerprint, reason);
  }
}

export { validateForkResult, ForkResultSchema } from "./schema.js";
export { detectArchetype, runOfflineForkEngine } from "./offline-engine.js";
export { detectAvailableProvider, runLlmForkEngine } from "./llm-engine.js";
