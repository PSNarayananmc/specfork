import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fingerprintRepo } from "../src/fingerprint.js";
import { analyzeTaskForks } from "../src/forks/index.js";
import {
  buildLlmUserPrompt,
  detectAvailableProvider,
  runLlmForkEngine,
} from "../src/forks/llm-engine.js";

const fixturesDir = path.resolve(import.meta.dirname, "fixtures");
const nextFp = fingerprintRepo(path.join(fixturesDir, "nextjs-prisma"));

const validForkPayload = {
  forks: [
    {
      id: "invite_expiry",
      question: "How long should invite links stay valid?",
      options: [
        { label: "7 days", reason: "Balances security and UX" },
        { label: "24 hours" },
      ],
      recommended: 0,
    },
    {
      id: "resend_failure",
      question: "What if Resend fails during invite creation?",
      options: [
        { label: "Keep Invite row and warn", reason: "Invite model in Prisma" },
        { label: "Roll back row and return 502" },
      ],
      recommended: 0,
    },
  ],
  likelyFiles: ["prisma/schema.prisma", "src/app/api/**"],
  nonGoals: ["No bulk CSV import"],
};

describe("LLM fork engine", () => {
  it("detects providers from env vars in priority order", () => {
    expect(detectAvailableProvider("auto", {})).toBe("offline");
    expect(detectAvailableProvider("auto", { OPENAI_API_KEY: "sk-test" })).toBe("openai");
    expect(detectAvailableProvider("auto", { ANTHROPIC_API_KEY: "ant-test" })).toBe("anthropic");
    expect(detectAvailableProvider("auto", { GEMINI_API_KEY: "gem-test" })).toBe("gemini");
    expect(detectAvailableProvider("auto", { SPECFORK_OLLAMA_URL: "http://localhost:11434" })).toBe("ollama");
    expect(detectAvailableProvider("offline", { OPENAI_API_KEY: "sk-test" })).toBe("offline");
  });

  it("sends ONLY compact fingerprint metadata (never raw schema/source code)", () => {
    const prompt = buildLlmUserPrompt("Add team member invites", nextFp);
    const parsed = JSON.parse(prompt) as Record<string, unknown>;
    expect(parsed.task).toBe("Add team member invites");
    expect(parsed.repoFingerprint).toBeDefined();
    expect(prompt).not.toContain("datasource db");
    expect(prompt).not.toContain("DATABASE_URL");
    expect(prompt).not.toContain("@id @default(cuid())");
  });

  it("parses valid OpenAI JSON responses", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(validForkPayload) } }],
      }),
    }) as unknown as typeof fetch;

    const result = await runLlmForkEngine("Add team member invites", nextFp, {
      provider: "openai",
      env: { OPENAI_API_KEY: "sk-test" },
      fetchImpl: mockFetch,
    });

    expect(result.engine).toBe("openai:gpt-4o-mini");
    expect(result.forks).toHaveLength(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("parses fenced JSON from Anthropic responses", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [
          {
            type: "text",
            text: `\`\`\`json\n${JSON.stringify(validForkPayload)}\n\`\`\``,
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const result = await runLlmForkEngine("Add team member invites", nextFp, {
      provider: "anthropic",
      env: { ANTHROPIC_API_KEY: "ant-test" },
      fetchImpl: mockFetch,
    });

    expect(result.engine).toBe("anthropic:claude-3-5-haiku-latest");
    expect(result.forks).toHaveLength(2);
  });

  it("falls back cleanly to offline engine on HTTP 429 rate limit", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    }) as unknown as typeof fetch;

    const result = await analyzeTaskForks("Add team member invites", nextFp, {
      provider: "openai",
      env: { OPENAI_API_KEY: "sk-test" },
      fetchImpl: mockFetch,
    });

    expect(result.engine).toBe("offline");
    expect(result.archetype).toBe("invites");
    expect(result.fallbackReason).toContain("429");
  });

  it("falls back cleanly to offline engine on malformed JSON or schema violation", async () => {
    const badFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"forks":[{"id":"only_one"}]}' } }],
      }),
    }) as unknown as typeof fetch;

    const result = await analyzeTaskForks("Add billing checkout", nextFp, {
      provider: "openai",
      env: { OPENAI_API_KEY: "sk-test" },
      fetchImpl: badFetch,
    });

    expect(result.engine).toBe("offline");
    expect(result.archetype).toBe("billing");
    expect(result.fallbackReason).toBeTruthy();
  });
});
