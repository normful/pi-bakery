import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { rgbColor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { pickCwdColor } from "./color.js";
import {
  colorModelId,
  formatClock,
  formatCwdForDisplay,
  formatDuration,
  formatMetric,
  formatTokens,
  getHomeDir,
  safeDivide,
  splitLastSegment,
  truncatePath,
} from "./format.js";
import type { LastTurnAverages, Stats, TurnCounts } from "./types.js";

/** Hash-colored text. Goes through `theme.style()` so 256-color terminals get a mapped shade. */
function hashColored(text: string, theme: Theme): string {
  const [r, g, b] = pickCwdColor(text);
  return theme.style(text, { fg: rgbColor(r, g, b) });
}

export function renderAboveEditorWidget(width: number, theme: Theme, stats: Stats): string[] {
  const displayCwd = formatCwdForDisplay(stats.cwd, getHomeDir());
  const truncated = displayCwd ? truncatePath(displayCwd) : "";
  let dir = "";
  if (truncated) {
    const { prefix, suffix } = splitLastSegment(truncated);
    dir = prefix
      ? theme.fg("syntaxFunction", prefix) + hashColored(suffix, theme)
      : hashColored(suffix, theme);
  }
  const branch = (() => {
    if (!stats.gitBranch) return "";
    const { prefix, suffix } = splitLastSegment(stats.gitBranch);
    if (!prefix) return theme.fg("muted", `⎇ ${suffix}`);
    return theme.fg("muted", `⎇ ${prefix}`) + hashColored(suffix, theme);
  })();
  const line1 = [dir, branch].filter(Boolean).join(" ");

  const modelParts: string[] = [];
  if (stats.modelId) {
    modelParts.push(colorModelId(stats.modelId, theme));
  }
  modelParts.push(theme.fg("syntaxNumber", `(⟐  ${stats.thinkingLevel})`));
  if (stats.modelProvider) {
    const provider = String(stats.modelProvider);
    // Abbreviate common provider prefixes, preserving any suffix
    const label = provider.replace(/opencode/gi, "oc").replace(/openrouter/gi, "or");
    modelParts.push(theme.fg("syntaxKeyword", label));
  }
  const model = modelParts.join(" ");

  return [` ${truncateToWidth(line1, width - 1)}`, ` ${truncateToWidth(model, width - 1)}`];
}

export function renderContextInfo(
  theme: Theme,
  stats: Stats,
  nowMs: number = Date.now(),
): string[] {
  const parts: string[] = [];

  // Context % (leftmost) — tighter bands, emoji + color
  if (stats.contextPct != null) {
    const pct = Math.round(stats.contextPct);
    let color: ThemeColor;
    let emoji: string;
    if (pct <= 10) {
      color = "success";
      emoji = "";
    } else if (pct <= 20) {
      color = "dim";
      emoji = "";
    } else if (pct <= 30) {
      color = "muted";
      emoji = "🟦";
    } else if (pct <= 40) {
      color = "toolTitle";
      emoji = "🟪";
    } else if (pct <= 50) {
      color = "warning";
      emoji = "🟧";
    } else {
      color = "error";
      emoji = "🟥";
    }
    parts.push(`${emoji} ${theme.fg(color, `${pct}%`)}`);
  } else {
    parts.push(theme.fg("syntaxType", "--%"));
  }

  // Context token usage (from cached stats, no ctx access)
  if (stats.contextTokens != null && stats.contextWindow > 0) {
    parts.push(
      theme.fg(
        "syntaxFunction",
        `${formatTokens(stats.contextTokens)}/${formatTokens(stats.contextWindow)}`,
      ),
    );
  }

  // Live elapsed timer
  if (stats.liveElapsed != null) {
    parts.push(theme.fg("syntaxOperator", `⏱ ${formatDuration(stats.liveElapsed)}`));
  }

  // Age of the conversation itself: when the last LLM response arrived.
  if (stats.lastResponseAt != null) {
    parts.push(theme.fg("dim", formatClock(stats.lastResponseAt, nowMs)));
  }

  return parts;
}

/**
 * Live characters-per-second for the phase that is streaming right now. Measured
 * against the phase's own start, so time spent in an earlier phase is not charged
 * to this one.
 */
export function renderStreamingMetrics(theme: Theme, counts: TurnCounts, nowMs: number): string[] {
  const phase = counts.streamPhase;
  if (!phase || counts.phaseStartMs === 0) return [];

  const icon = phase === "thinking" ? "⟐" : phase === "toolcall" ? "⚙" : "≡";
  const elapsedMs = nowMs - counts.phaseStartMs;
  if (elapsedMs <= 0 || counts.phaseCharCount <= 0) return [];

  const rawCps = safeDivide(counts.phaseCharCount, elapsedMs);
  if (rawCps <= 0) return [];

  return [formatMetric(rawCps, "cps", icon, theme)];
}

export function renderLastTurnMetrics(theme: Theme, avgs: LastTurnAverages): string[] {
  const cpsEntries: Array<{ icon: string; cps: number | null }> = [
    { icon: "⟐", cps: avgs.avgThinkingCps },
    { icon: "⚙", cps: avgs.avgToolcallCps },
    { icon: "≡", cps: avgs.avgAnswerCps },
  ];
  const active = cpsEntries.filter((e) => e.cps != null && e.cps > 0);
  if (active.length === 0) return [];

  const metricParts = active.map((e) => formatMetric(e.cps as number, "cps", e.icon, theme));
  return [metricParts.join(" ")];
}

export function buildFooterLeft(theme: Theme, stats: Stats, nowMs: number = Date.now()): string {
  const parts: string[] = [...renderContextInfo(theme, stats, nowMs)];

  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

export function buildFooterRight(theme: Theme, stats: Stats, metricParts: string[]): string {
  const parts: string[] = [...metricParts];

  // Cost in millicents (1 dollar = 100 cents = 100,000 millicents)
  const usage = stats.cachedUsage;
  const millicents = Math.round(usage.cost * 100_000);
  parts.push(theme.fg("syntaxFunction", `${millicents}m¢`));

  // Cache:input:output ratio, normalized so output=1
  //   cache = syntaxComment,  input = syntaxVariable,  output = syntaxString,  colons = dim
  // `usage.input` already excludes cache reads/writes, so it is the uncached portion.
  if (usage.output > 0) {
    const cacheRatio = Math.round(usage.cacheRead / usage.output);
    const inputRatio = Math.round(usage.input / usage.output);
    const colon = theme.fg("dim", ":");
    parts.push(
      `${theme.fg("syntaxComment", `${cacheRatio}c`)}${colon}` +
        `${theme.fg("syntaxVariable", `${inputRatio}i`)}${colon}` +
        `${theme.fg("syntaxString", `1o`)}`,
    );
  }

  return parts.length > 0 ? `${parts.join(" ")} ` : "";
}

/** Status texts set by other extensions via `ctx.ui.setStatus()`. Sorted, single-spaced, one line. */
export function renderStatusLine(
  width: number,
  theme: Theme,
  statuses: readonly (readonly [string, string])[],
): string | undefined {
  if (statuses.length === 0) return undefined;
  const line = [...statuses]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, text]) =>
      text
        .replace(/[\r\n\t]/g, " ")
        .replace(/ +/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join(" ");
  if (!line) return undefined;
  return truncateToWidth(line, width, theme.fg("dim", "..."));
}

/** Left-aligned content plus right-aligned content on one line, dropping the right side first. */
export function layoutFooterLine(width: number, left: string, right: string): string {
  const leftWidth = visibleWidth(left);
  const minPadding = 1;
  let rightOut = right;
  let rightWidth = visibleWidth(right);

  if (leftWidth + rightWidth + minPadding > width) {
    const available = width - leftWidth - minPadding;
    rightOut = available > 0 ? truncateToWidth(right, available, "") : "";
    rightWidth = visibleWidth(rightOut);
  }

  const padding = " ".repeat(Math.max(0, width - leftWidth - rightWidth));
  return truncateToWidth(left + padding + rightOut, width);
}

export function renderFooter(
  width: number,
  theme: Theme,
  stats: Stats,
  metricParts: string[],
  statuses: readonly (readonly [string, string])[] = [],
  nowMs: number = Date.now(),
): string[] {
  const line = layoutFooterLine(
    width,
    buildFooterLeft(theme, stats, nowMs),
    buildFooterRight(theme, stats, metricParts),
  );
  const statusLine = renderStatusLine(width, theme, statuses);
  return statusLine ? [line, statusLine] : [line];
}
