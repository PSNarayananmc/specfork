import type {
  ForkAnalysis,
  LlmProvider,
  ProviderName,
  RepoFingerprint,
} from "../types.js";
import { validateForkResult } from "./schema.js";

const DEFAULT_MODELS: Record<LlmProvider, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  gemini: "gemini-2.0-flash",
  ollama: "llama3.1",
};

export interface LlmCallOptions {
  provider: LlmProvider;
  model?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function detectAvailableProvider(
  requested: ProviderName = "auto",
  env: NodeJS.ProcessEnv = process.env,
): LlmProvider | "offline" {
  if (requested === "offline") return "offline";
  if (requested !== "auto") return requested;

  if (env.OPENAI_API_KEY?.trim()) return "openai";
  if (env.ANTHROPIC_API_KEY?.trim()) return "anthropic";
  if (env.GEMINI_API_KEY?.trim()) return "gemini";
  if (env.SPECFORK_OLLAMA_URL?.trim()) return "ollama";
  return "offline";
}

export function buildLlmSystemPrompt(): string {
  return [
    "You are specfork, a pre-code decision gate.",
    "Given a software task and a compact JSON repo fingerprint (never raw source code), identify ONLY the 3 to 5 highest-leverage missing product/architecture edge-case decisions.",
    "Return ONLY valid JSON matching this exact shape (no markdown, no commentary):",
    "{",
    '  "forks": [',
    "    {",
    '      "id": "snake_case_id",',
    '      "question": "Short direct question ending with ?",',
    '      "options": [',
    '        { "label": "Concrete choice <= 80 chars", "reason": "Optional repo-grounded reason" }',
    "      ],",
    '      "recommended": 0',
    "    }",
    "  ],",
    '  "likelyFiles": ["optional/path/or/glob"],',
    '  "nonGoals": ["Short explicit exclusion 1", "Short explicit exclusion 2"]',
    "}",
    "Rules:",
    "- forks length MUST be 2..5 (prefer 3..4).",
    "- Each fork MUST have 2..4 concrete options.",
    "- Every question MUST end with '?' and be <= 120 chars.",
    "- recommended MUST be a valid 0-based index into options.",
    "- Ground reasons in the provided repo fingerprint only.",
    "- nonGoals length MUST be 1..3.",
  ].join("\n");
}

export function buildLlmUserPrompt(
  task: string,
  fingerprint: RepoFingerprint,
): string {
  // Explicitly send ONLY the compact fingerprint metadata — never raw source code.
  const compactFingerprint = {
    rootName: fingerprint.rootName,
    languages: fingerprint.languages,
    frameworks: fingerprint.frameworks,
    orm: fingerprint.orm
      ? {
          name: fingerprint.orm.name,
          schemaPath: fingerprint.orm.schemaPath,
          models: fingerprint.orm.models.slice(0, 25),
          tenantColumns: fingerprint.orm.tenantColumns,
        }
      : undefined,
    auth: fingerprint.auth,
    payments: fingerprint.payments,
    email: fingerprint.email,
    storage: fingerprint.storage,
    queues: fingerprint.queues,
    rateLimiting: fingerprint.rateLimiting,
    multiTenant: fingerprint.multiTenant,
    tenantColumns: fingerprint.tenantColumns,
    topLevelDirs: fingerprint.topLevelDirs.slice(0, 15),
  };

  return JSON.stringify({
    task,
    repoFingerprint: compactFingerprint,
  });
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("LLM response did not contain valid JSON");
  }
}

async function callOpenAI(
  model: string,
  system: string,
  user: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<string> {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
  const baseUrl = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(
    /\/+$/,
    "",
  );
  const res = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`OpenAI API error: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenAI API returned empty content");
  return content;
}

async function callAnthropic(
  model: string,
  system: string,
  user: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<string> {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
  const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      temperature: 0.2,
      system,
      messages: [{ role: "user", content: user }],
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Anthropic API error: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const textBlock = data.content?.find((c) => c.type === "text")?.text;
  if (!textBlock) throw new Error("Anthropic API returned empty content");
  return textBlock;
}

async function callGemini(
  model: string,
  system: string,
  user: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<string> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
      },
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Gemini API error: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini API returned empty content");
  return text;
}

async function callOllama(
  model: string,
  system: string,
  user: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<string> {
  const baseUrl = (env.SPECFORK_OLLAMA_URL ?? "http://localhost:11434").replace(
    /\/+$/,
    "",
  );
  const res = await fetchImpl(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      format: "json",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Ollama API error: HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    message?: { content?: string };
  };
  const content = data.message?.content;
  if (!content) throw new Error("Ollama API returned empty content");
  return content;
}

export async function runLlmForkEngine(
  task: string,
  fingerprint: RepoFingerprint,
  options: LlmCallOptions,
): Promise<ForkAnalysis> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = options.model?.trim() || DEFAULT_MODELS[options.provider];
  const system = buildLlmSystemPrompt();
  const user = buildLlmUserPrompt(task, fingerprint);

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 20_000,
  );

  let rawText: string;
  try {
    switch (options.provider) {
      case "openai":
        rawText = await callOpenAI(model, system, user, env, fetchImpl, controller.signal);
        break;
      case "anthropic":
        rawText = await callAnthropic(model, system, user, env, fetchImpl, controller.signal);
        break;
      case "gemini":
        rawText = await callGemini(model, system, user, env, fetchImpl, controller.signal);
        break;
      case "ollama":
        rawText = await callOllama(model, system, user, env, fetchImpl, controller.signal);
        break;
    }
  } finally {
    clearTimeout(timer);
  }

  const parsed = extractJsonObject(rawText);
  const validated = validateForkResult(parsed);

  return {
    ...validated,
    engine: `${options.provider}:${model}`,
  };
}
