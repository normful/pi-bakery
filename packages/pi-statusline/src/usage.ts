import type { Usage } from "@earendil-works/pi-ai";
import type { UsageStats } from "./types.js";

/**
 * Minimal structural view of a session entry that can carry usage. Matches the
 * host's `ReadonlySessionManager.getEntries()` without depending on an internal
 * entry union, so cache-warm entries, compaction summaries and tool results all
 * get counted alongside assistant messages.
 */
export interface UsageBearingEntry {
  readonly type: string;
  readonly message?: { readonly role?: string; readonly usage?: Usage } | undefined;
  readonly usage?: Usage | undefined;
}

export function emptyUsage(): UsageStats {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
}

export function addUsage(totals: UsageStats, usage: Usage | undefined): void {
  if (!usage) return;
  totals.input += usage.input;
  totals.output += usage.output;
  totals.cacheRead += usage.cacheRead;
  totals.cacheWrite += usage.cacheWrite;
  totals.cost += usage.cost?.total ?? 0;
}

/** Sum every usage-bearing entry, mirroring how the host's built-in footer totals. */
export function accumulateUsage(entries: readonly UsageBearingEntry[]): UsageStats {
  const totals = emptyUsage();
  for (const entry of entries) {
    if (entry.type === "usage") {
      addUsage(totals, entry.usage);
    } else if (entry.type === "compaction" || entry.type === "branch_summary") {
      addUsage(totals, entry.usage);
    } else if (entry.type === "message") {
      const role = entry.message?.role;
      if (role === "assistant" || role === "toolResult") addUsage(totals, entry.message?.usage);
    }
  }
  return totals;
}

export interface UsageTracker {
  /** Cached totals, re-summed only when the session leaf moved. */
  get(leafId: string | null, readEntries: () => readonly UsageBearingEntry[]): UsageStats;
}

/**
 * The session is append-only and every append moves the leaf, so the leaf id is a
 * complete staleness signal — a hit avoids copying the whole session on repaint.
 */
export function createUsageTracker(): UsageTracker {
  let cached: { leafId: string | null; usage: UsageStats } | undefined;
  return {
    get(leafId, readEntries) {
      if (cached && cached.leafId === leafId) return cached.usage;
      const usage = accumulateUsage(readEntries());
      cached = { leafId, usage };
      return usage;
    },
  };
}
