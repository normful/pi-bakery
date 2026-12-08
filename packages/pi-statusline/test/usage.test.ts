import type { Usage } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import { accumulateUsage, addUsage, createUsageTracker, emptyUsage } from "../src/usage.js";
import type { UsageBearingEntry } from "../src/usage.js";

const BASE_USAGE: Usage = {
  input: 10,
  output: 20,
  cacheRead: 5,
  cacheWrite: 2,
  totalTokens: 37,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.5 },
} as Usage;

const usage = (over: Partial<Usage> = {}): Usage => ({ ...BASE_USAGE, ...over });

const costOf = (total: number) => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total });

function assistant(usageValue: Usage = usage()): UsageBearingEntry {
  return { type: "message", message: { role: "assistant", usage: usageValue } };
}

function toolResult(usageValue: Usage = usage()): UsageBearingEntry {
  return { type: "message", message: { role: "toolResult", usage: usageValue } };
}

describe("addUsage", () => {
  it("ignores undefined usage", () => {
    const totals = emptyUsage();
    addUsage(totals, undefined);
    expect(totals).toEqual(emptyUsage());
  });

  it("sums tokens and cost.total", () => {
    const totals = emptyUsage();
    addUsage(totals, usage());
    expect(totals).toEqual({ input: 10, output: 20, cacheRead: 5, cacheWrite: 2, cost: 0.5 });
  });
});

describe("accumulateUsage", () => {
  it("counts assistant messages", () => {
    expect(accumulateUsage([assistant(), assistant()])).toEqual({
      input: 20,
      output: 40,
      cacheRead: 10,
      cacheWrite: 4,
      cost: 1,
    });
  });

  it("counts tool-result usage", () => {
    // Regression: tool results carry usage; the old reducer only read assistant messages.
    expect(accumulateUsage([assistant(), toolResult()])).toEqual({
      input: 20,
      output: 40,
      cacheRead: 10,
      cacheWrite: 4,
      cost: 1,
    });
  });

  it("counts cache-warm and compaction usage entries", () => {
    // Regression: these were invisible, so cumulative cost under-reported.
    const entries: UsageBearingEntry[] = [
      assistant(),
      { type: "usage", usage: usage({ cost: costOf(0.25) }) },
      { type: "compaction", usage: usage({ cost: costOf(0.75) }) },
      { type: "branch_summary", usage: usage({ cost: costOf(1.5) }) },
    ];
    const totals = accumulateUsage(entries);
    expect(totals.cost).toBeCloseTo(3);
    expect(totals.input).toBe(40);
  });

  it("ignores non-usage roles and unrelated entry types", () => {
    const entries: UsageBearingEntry[] = [
      { type: "message", message: { role: "user" } },
      { type: "message", message: { role: "custom" } },
      { type: "model_change" },
      { type: "session_info" },
      { type: "message", message: { role: "toolResult" } },
    ];
    expect(accumulateUsage(entries)).toEqual(emptyUsage());
  });

  it("tolerates entries with no cost object", () => {
    const totals = accumulateUsage([
      { type: "usage", usage: { ...usage(), cost: undefined } as unknown as Usage },
    ]);
    expect(totals.cost).toBe(0);
    expect(totals.input).toBe(10);
  });

  it("returns zeros for an empty session", () => {
    expect(accumulateUsage([])).toEqual(emptyUsage());
  });
});

describe("createUsageTracker", () => {
  it("re-sums only when the leaf moves", () => {
    const tracker = createUsageTracker();
    const readEntries = vi.fn(() => [assistant()]);

    const first = tracker.get("leaf-1", readEntries);
    expect(readEntries).toHaveBeenCalledTimes(1);

    // Same leaf: a repaint must not copy or re-sum the whole session.
    const second = tracker.get("leaf-1", readEntries);
    expect(readEntries).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);

    tracker.get("leaf-2", readEntries);
    expect(readEntries).toHaveBeenCalledTimes(2);
  });

  it("re-sums when the session starts with no leaf yet", () => {
    const tracker = createUsageTracker();
    const readEntries = vi.fn(() => [assistant()]);
    tracker.get(null, readEntries);
    tracker.get(null, readEntries);
    expect(readEntries).toHaveBeenCalledTimes(1);
    tracker.get("leaf-1", readEntries);
    expect(readEntries).toHaveBeenCalledTimes(2);
  });
});
