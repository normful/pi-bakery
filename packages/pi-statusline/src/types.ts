import type { ThinkingLevel } from "@earendil-works/pi-agent-core";

export interface UsageStats {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export interface Stats {
  contextPct: number | null | undefined;
  contextTokens: number | null;
  contextWindow: number;
  gitBranch: string;
  cwd: string;
  liveElapsed: number | undefined;
  /** When the last LLM response arrived, so an idle chat can be judged stale. */
  lastResponseAt: number | null;
  modelProvider: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
  // Cached usage for footer display (no ctx access during render)
  cachedUsage: UsageStats;
}

export interface TurnCounts {
  /** Characters streamed in the whole assistant message (drives the per-message averages). */
  answerCharCount: number;
  thinkingCharCount: number;
  toolcallCharCount: number;
  /** Characters streamed in the current phase only (drives the live CPS readout). */
  phaseCharCount: number;
  streamPhase: "thinking" | "text" | "toolcall" | null;
  /** Timestamp the current phase started, 0 when no phase is active. */
  phaseStartMs: number;
}

export interface LastTurnAverages {
  avgAnswerCps: number | null;
  avgThinkingCps: number | null;
  avgToolcallCps: number | null;
}
