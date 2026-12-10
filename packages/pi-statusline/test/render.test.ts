import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { lookupSpeedRgb, pickCwdColor } from "../src/color.js";
import { formatMetric } from "../src/format.js";
import {
  buildFooterLeft,
  buildFooterRight,
  layoutFooterLine,
  renderAboveEditorWidget,
  renderContextInfo,
  renderFooter,
  renderLastTurnMetrics,
  renderStatusLine,
  renderStreamingMetrics,
} from "../src/render.js";
import type { LastTurnAverages, Stats, TurnCounts } from "../src/types.js";
import { fg, makeTheme, rgbEscape, rgbText, stripAnsi } from "./helpers.js";

const theme = makeTheme();

function makeStats(overrides: Partial<Stats> = {}): Stats {
  return {
    contextPct: undefined,
    contextTokens: null,
    contextWindow: 0,
    gitBranch: "",
    cwd: "/proj/myapp",
    liveElapsed: undefined,
    lastResponseAt: null,
    modelProvider: "",
    modelId: "",
    thinkingLevel: "off" as ThinkingLevel,
    cachedUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    ...overrides,
  };
}

describe("renderContextInfo", () => {
  it("shows --% when contextPct is unset", () => {
    expect(renderContextInfo(theme, makeStats())).toEqual([fg("syntaxType", "--%")]);
    expect(renderContextInfo(theme, makeStats({ contextPct: null }))).toEqual([
      fg("syntaxType", "--%"),
    ]);
  });

  it.each([
    [5, "success", ""],
    [10, "success", ""],
    [15, "dim", ""],
    [25, "muted", "🟦"],
    [35, "toolTitle", "🟪"],
    [45, "warning", "🟧"],
    [75, "error", "🟥"],
  ])("maps pct %i to color %s with emoji %j", (pct, color, emoji) => {
    const parts = renderContextInfo(theme, makeStats({ contextPct: pct }));
    expect(parts[0]).toBe(`${emoji} ${fg(color, `${pct}%`)}`);
  });

  it("appends token usage when tokens and window are known", () => {
    const parts = renderContextInfo(
      theme,
      makeStats({ contextPct: null, contextTokens: 50_000, contextWindow: 200_000 }),
    );
    expect(parts).toContain(fg("syntaxFunction", "50K/200K"));
  });

  it("omits token usage when window is 0", () => {
    const parts = renderContextInfo(
      theme,
      makeStats({ contextPct: null, contextTokens: 50_000, contextWindow: 0 }),
    );
    expect(parts).toEqual([fg("syntaxType", "--%")]);
  });

  it("appends the live elapsed timer when set", () => {
    const parts = renderContextInfo(theme, makeStats({ contextPct: null, liveElapsed: 1_500 }));
    expect(parts).toContain(fg("syntaxOperator", "⏱ 1.5s"));
  });

  it("omits the last-response clock until a response has arrived", () => {
    const parts = renderContextInfo(theme, makeStats({ contextPct: null }));
    expect(parts).toEqual([fg("syntaxType", "--%")]);
  });

  it("appends the last-response clock, measured against the injected now", () => {
    const now = new Date(2026, 11, 8, 14, 40).getTime();
    const last = new Date(2026, 11, 8, 14, 32).getTime();
    const parts = renderContextInfo(
      theme,
      makeStats({ contextPct: null, lastResponseAt: last }),
      now,
    );
    expect(parts).toContain(fg("dim", "14:32"));
  });

  it("trails the elapsed timer so live duration reads before wall clock", () => {
    const now = new Date(2026, 11, 8, 14, 40).getTime();
    const last = new Date(2026, 11, 8, 14, 32).getTime();
    const parts = renderContextInfo(
      theme,
      makeStats({ contextPct: null, liveElapsed: 1_500, lastResponseAt: last }),
      now,
    );
    expect(parts.at(-1)).toBe(fg("dim", "14:32"));
  });
});

describe("buildFooterLeft", () => {
  it("prefixes the context info with a space", () => {
    expect(buildFooterLeft(theme, makeStats())).toBe(` ${fg("syntaxType", "--%")}`);
  });
});

describe("buildFooterRight", () => {
  it("renders millicents cost with a trailing space", () => {
    const out = buildFooterRight(theme, makeStats(), []);
    expect(out).toBe(`${fg("syntaxFunction", "0m¢")} `);
  });

  it("converts dollars to millicents", () => {
    const stats = makeStats({
      cachedUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.001 },
    });
    expect(buildFooterRight(theme, stats, [])).toBe(`${fg("syntaxFunction", "100m¢")} `);
  });

  it("renders the cache:input:output ratio normalized to output=1", () => {
    const stats = makeStats({
      cachedUsage: { input: 1_000, output: 100, cacheRead: 500, cacheWrite: 0, cost: 0 },
    });
    const ratio =
      fg("syntaxComment", "5c") +
      fg("dim", ":") +
      fg("syntaxVariable", "10i") +
      fg("dim", ":") +
      fg("syntaxString", "1o");
    expect(buildFooterRight(theme, stats, [])).toBe(`${fg("syntaxFunction", "0m¢")} ${ratio} `);
  });

  it("uses usage.input as the uncached portion instead of re-subtracting cache", () => {
    // Regression: the ratio subtracted cacheRead/cacheWrite from an already
    // uncached `input`, clamping every cached session to "0i".
    const stats = makeStats({
      cachedUsage: { input: 500, output: 300, cacheRead: 20_000, cacheWrite: 0, cost: 0 },
    });
    const ratio =
      fg("syntaxComment", "67c") +
      fg("dim", ":") +
      fg("syntaxVariable", "2i") +
      fg("dim", ":") +
      fg("syntaxString", "1o");
    expect(buildFooterRight(theme, stats, [])).toBe(`${fg("syntaxFunction", "0m¢")} ${ratio} `);
  });

  it("omits the ratio when output is 0", () => {
    const stats = makeStats({
      cachedUsage: { input: 1_000, output: 0, cacheRead: 500, cacheWrite: 0, cost: 0 },
    });
    expect(buildFooterRight(theme, stats, [])).toBe(`${fg("syntaxFunction", "0m¢")} `);
  });

  it("prepends any metric parts passed in", () => {
    const out = buildFooterRight(theme, makeStats(), ["METRIC"]);
    expect(out.startsWith("METRIC ")).toBe(true);
  });
});

describe("layoutFooterLine", () => {
  it("right-aligns the right side when both fit", () => {
    const line = layoutFooterLine(20, "LEFT", "RIGHT");
    expect(stripAnsi(line)).toBe("LEFT           RIGHT");
  });

  it("truncates the right side to preserve the left", () => {
    const line = layoutFooterLine(20, "L".repeat(10), "R".repeat(20));
    expect(visibleWidth(line)).toBe(20);
    expect(stripAnsi(line)).toBe(`${"L".repeat(10)} ${"R".repeat(9)}`);
  });

  it("drops the right side when the left alone already overflows", () => {
    // Regression: the old layout concatenated first and truncated last, so a
    // narrow terminal lost the right side to an ellipsis rather than a clean cut.
    const line = layoutFooterLine(5, "L".repeat(10), "RIGHT");
    expect(visibleWidth(line)).toBeLessThanOrEqual(5);
    expect(stripAnsi(line)).not.toContain("RIGHT");
  });
});

describe("renderStatusLine", () => {
  it("returns undefined when nothing is set", () => {
    expect(renderStatusLine(80, theme, [])).toBeUndefined();
    expect(renderStatusLine(80, theme, [["a", "   "]])).toBeUndefined();
  });

  it("sorts statuses by key and joins them on one line", () => {
    expect(
      stripAnsi(
        renderStatusLine(80, theme, [
          ["zeta", "z"],
          ["alpha", "a"],
        ]) as string,
      ),
    ).toBe("a z");
  });

  it("collapses newlines and repeated spaces", () => {
    expect(stripAnsi(renderStatusLine(80, theme, [["k", "a\nb\t\tc   d"]]) as string)).toBe(
      "a b c d",
    );
  });

  it("truncates to the width", () => {
    const line = renderStatusLine(5, theme, [["k", "abcdefghij"]]) as string;
    expect(visibleWidth(line)).toBeLessThanOrEqual(5);
  });
});

describe("renderFooter", () => {
  it("lays out left and right within the width", () => {
    const line = renderFooter(80, theme, makeStats(), [])[0] as string;
    expect(visibleWidth(line)).toBeLessThanOrEqual(80);
    const plain = stripAnsi(line);
    expect(plain).toContain("--%");
    expect(plain).toContain("0m¢");
  });

  it("stays within a tiny width", () => {
    const line = renderFooter(5, theme, makeStats(), [])[0] as string;
    expect(visibleWidth(line)).toBeLessThanOrEqual(5);
    expect(stripAnsi(line)).toContain("--%");
  });

  it("appends other extensions' status texts as an extra line", () => {
    const lines = renderFooter(
      80,
      theme,
      makeStats(),
      [],
      [
        ["plan-mode", "PLAN"],
        ["bg", "1 job"],
      ],
    );
    expect(lines).toHaveLength(2);
    expect(stripAnsi(lines[1] as string)).toBe("1 job PLAN");
  });

  it("returns a single line when no statuses are set", () => {
    expect(renderFooter(80, theme, makeStats(), [])).toHaveLength(1);
  });
});

describe("renderAboveEditorWidget", () => {
  it("renders a dir line and a model line", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({
        cwd: "/proj/myapp",
        gitBranch: "main",
        modelId: "gpt-4o",
        modelProvider: "openrouter",
      });
      const lines = renderAboveEditorWidget(80, theme, stats);
      expect(lines).toHaveLength(2);

      const dirLine = stripAnsi(lines[0] as string);
      expect(dirLine).toContain("/p/");
      expect(dirLine).toContain("myapp");
      expect(dirLine).toContain("⎇ main");

      const modelLine = stripAnsi(lines[1] as string);
      expect(modelLine).toContain("gpt-4o");
      expect(modelLine).toContain("(⟐  off)");
      expect(modelLine).toContain("or"); // openrouter abbreviated
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("colors the hash-colored segment through theme.style (mode-aware escapes)", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({ cwd: "/proj/myapp" });
      const dirLine = renderAboveEditorWidget(80, theme, stats)[0] as string;
      // The hash-colored segment is wrapped by theme.style, not a raw 38;2 + \x1b[0m pair.
      expect(dirLine).toContain(`${rgbEscape(pickCwdColor("myapp"))}myapp\x1b[39m`);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("replaces the HOME prefix with ~", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({ cwd: "/home/test/code/pi-bakery" });
      const dirLine = stripAnsi(renderAboveEditorWidget(80, theme, stats)[0] as string);
      expect(dirLine).toContain("~/c/");
      expect(dirLine).toContain("pi-bakery");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not collapse a sibling directory that shares the HOME prefix", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({ cwd: "/home/tester/app" });
      const dirLine = stripAnsi(renderAboveEditorWidget(80, theme, stats)[0] as string);
      expect(dirLine).not.toContain("~");
      expect(dirLine).toContain("/h/t/app");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("abbreviates Windows paths", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({ cwd: "C:\\Users\\norman\\code" });
      const dirLine = stripAnsi(renderAboveEditorWidget(80, theme, stats)[0] as string);
      expect(dirLine).toContain("C:\\U\\n\\code");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("splits a slashed branch into muted prefix + colored suffix", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({ gitBranch: "feature/foo" });
      const dirLine = stripAnsi(renderAboveEditorWidget(80, theme, stats)[0] as string);
      expect(dirLine).toContain("⎇ feature/");
      expect(dirLine).toContain("foo");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("renders only the thinking level when model and provider are empty", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const modelLine = stripAnsi(
        renderAboveEditorWidget(80, theme, makeStats())[1] as string,
      ).trim();
      expect(modelLine).toBe("(⟐  off)");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps both lines within the requested width", () => {
    vi.stubEnv("HOME", "/home/test");
    try {
      const stats = makeStats({ modelId: "a-very-long-model-identifier", gitBranch: "main" });
      const lines = renderAboveEditorWidget(10, theme, stats);
      expect(visibleWidth(lines[0] as string)).toBeLessThanOrEqual(10);
      expect(visibleWidth(lines[1] as string)).toBeLessThanOrEqual(10);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("renderStreamingMetrics", () => {
  const counts = (over: Partial<TurnCounts> = {}): TurnCounts => ({
    answerCharCount: 0,
    thinkingCharCount: 0,
    toolcallCharCount: 0,
    phaseCharCount: 0,
    streamPhase: null,
    phaseStartMs: 0,
    ...over,
  });

  it("returns nothing without an active phase", () => {
    expect(
      renderStreamingMetrics(theme, counts({ phaseCharCount: 10, phaseStartMs: 1_000 }), 2_000),
    ).toEqual([]);
  });

  it("returns nothing once the phase has been cleared", () => {
    // Regression: a finished message used to keep a stale phase and decay to 0cps.
    expect(renderStreamingMetrics(theme, counts({ streamPhase: "text" }), 2_000)).toEqual([]);
  });

  it("computes cps for the active text phase", () => {
    const out = renderStreamingMetrics(
      theme,
      counts({ streamPhase: "text", phaseCharCount: 100, phaseStartMs: 1_000 }),
      2_000,
    );
    expect(out).toEqual([formatMetric(100, "cps", "≡", theme)]);
  });

  it("measures only the current phase, not the whole message", () => {
    // 30s of thinking before the text phase must not be charged to text cps.
    const out = renderStreamingMetrics(
      theme,
      counts({
        streamPhase: "text",
        thinkingCharCount: 5_000,
        answerCharCount: 200,
        phaseCharCount: 200,
        phaseStartMs: 31_000,
      }),
      32_000,
    );
    expect(out).toEqual([formatMetric(200, "cps", "≡", theme)]);
  });

  it("computes cps for thinking and toolcall phases with their icons", () => {
    expect(
      renderStreamingMetrics(
        theme,
        counts({ streamPhase: "thinking", phaseCharCount: 50, phaseStartMs: 1_000 }),
        2_000,
      ),
    ).toEqual([formatMetric(50, "cps", "⟐", theme)]);
    expect(
      renderStreamingMetrics(
        theme,
        counts({ streamPhase: "toolcall", phaseCharCount: 30, phaseStartMs: 1_000 }),
        2_000,
      ),
    ).toEqual([formatMetric(30, "cps", "⚙", theme)]);
  });

  it("returns nothing for zero chars or non-positive elapsed", () => {
    expect(
      renderStreamingMetrics(
        theme,
        counts({ streamPhase: "text", phaseCharCount: 0, phaseStartMs: 1_000 }),
        2_000,
      ),
    ).toEqual([]);
    expect(
      renderStreamingMetrics(
        theme,
        counts({ streamPhase: "text", phaseCharCount: 10, phaseStartMs: 2_000 }),
        2_000,
      ),
    ).toEqual([]);
    expect(
      renderStreamingMetrics(
        theme,
        counts({ streamPhase: "text", phaseCharCount: 10, phaseStartMs: 3_000 }),
        2_000,
      ),
    ).toEqual([]);
  });

  it("colors through theme.style rather than a hardcoded truecolor escape", () => {
    const out = renderStreamingMetrics(
      theme,
      counts({ streamPhase: "text", phaseCharCount: 100, phaseStartMs: 1_000 }),
      2_000,
    );
    expect(out[0]).toBe(rgbText("≡ 100cps", lookupSpeedRgb(100)));
  });
});

describe("renderLastTurnMetrics", () => {
  const avgs = (over: Partial<LastTurnAverages> = {}): LastTurnAverages => ({
    avgAnswerCps: null,
    avgThinkingCps: null,
    avgToolcallCps: null,
    ...over,
  });

  it("returns nothing when all averages are null or non-positive", () => {
    expect(renderLastTurnMetrics(theme, avgs())).toEqual([]);
    expect(renderLastTurnMetrics(theme, avgs({ avgAnswerCps: 0, avgThinkingCps: -5 }))).toEqual([]);
  });

  it("joins active metrics in thinking/toolcall/answer order", () => {
    const out = renderLastTurnMetrics(theme, avgs({ avgThinkingCps: 50, avgAnswerCps: 100 }));
    expect(out).toEqual([
      `${formatMetric(50, "cps", "⟐", theme)} ${formatMetric(100, "cps", "≡", theme)}`,
    ]);
  });
});
