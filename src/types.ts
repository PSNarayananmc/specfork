export type ProviderName =
  | "auto"
  | "openai"
  | "anthropic"
  | "gemini"
  | "ollama"
  | "offline";

export type LlmProvider = "openai" | "anthropic" | "gemini" | "ollama";

export interface OrmInfo {
  name: string;
  schemaPath?: string;
  models: string[];
  tenantColumns: string[];
}

export interface RepoFingerprint {
  rootName: string;
  languages: string[];
  frameworks: string[];
  orm?: OrmInfo;
  auth: string[];
  payments: string[];
  email: string[];
  storage: string[];
  queues: string[];
  rateLimiting: string[];
  multiTenant: boolean;
  tenantColumns: string[];
  topLevelDirs: string[];
  compactSummary: string;
}

export interface ForkOption {
  label: string;
  reason?: string;
}

export interface ForkQuestion {
  id: string;
  question: string;
  options: ForkOption[];
  recommended: number;
}

export interface ForkResult {
  forks: ForkQuestion[];
  likelyFiles?: string[];
  nonGoals: string[];
}

export interface ForkAnalysis extends ForkResult {
  engine: string;
  archetype?: string;
  fallbackReason?: string;
}

export interface LockedDecision {
  id: string;
  question: string;
  choice: string;
  reason?: string;
  recommended?: boolean;
  custom?: boolean;
}

export interface SpecContract {
  task: string;
  slug: string;
  stackSummary: string;
  decisions: LockedDecision[];
  nonGoals: string[];
  likelyFiles?: string[];
  engine?: string;
  createdAt: string;
}

export interface SavedSpecEntry {
  slug: string;
  path: string;
  title: string;
  updatedAt: string;
}

export interface ResolvedTaskInput {
  task: string;
  source: "inline" | "file" | "github-issue";
  sourceRef?: string;
}
