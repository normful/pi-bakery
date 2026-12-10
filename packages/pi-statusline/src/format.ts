import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { rgbColor } from "@earendil-works/pi-tui";
import { lookupSpeedRgb } from "./color.js";

export function colorModelId(modelId: string, theme: Theme): string {
  // Build colored version of model ID highlighting "omni" and trailing "free".
  const result = modelId;
  const parts: string[] = [];
  // Regex for omni (case-insensitive as per typical model IDs).
  const omniRegex = /omni/gi;
  let lastIndex = 0;
  let match;
  while ((match = omniRegex.exec(result)) !== null) {
    // Add part before match.
    if (match.index > lastIndex) {
      parts.push(theme.fg("syntaxNumber", result.slice(lastIndex, match.index)));
    }
    // Add the omni part with syntaxFunction.
    parts.push(
      theme.fg("syntaxFunction", result.slice(match.index, match.index + match[0].length)),
    );
    lastIndex = omniRegex.lastIndex;
  }
  // Add remaining part.
  if (lastIndex < result.length) {
    parts.push(theme.fg("syntaxNumber", result.slice(lastIndex)));
  }
  // Now handle trailing free pattern on the whole string (after omni coloring).
  const freeMatch = result.match(/(:free|-free)$/);
  if (freeMatch) {
    const freeStr = freeMatch[0];
    const freeText = freeStr.slice(1); // "free"
    const separator = freeStr[0]; // ":" or "-"
    const prefix = result.slice(0, -freeStr.length);
    // Recursively apply omni coloring to prefix, then color separator + free.
    const coloredPrefix = colorModelId(prefix, theme);
    return (
      coloredPrefix + theme.fg("syntaxNumber", separator) + theme.fg("syntaxFunction", freeText)
    );
  }
  // If no free pattern, return the parts joined.
  return parts.join("");
}

/** Split a path into everything up to and including the last separator, plus the final segment. */
export function splitLastSegment(path: string): { prefix: string; suffix: string } {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (idx < 0) return { prefix: "", suffix: path };
  return { prefix: path.slice(0, idx + 1), suffix: path.slice(idx + 1) };
}

/**
 * Abbreviate path segments (except the last) to first char, unless ≤3 chars.
 * Splits on both separators so Windows paths abbreviate the same way as POSIX ones.
 */
export function truncatePath(path: string): string {
  if (path === "") return path;
  const parts = path.split(/[\\/]/);
  if (parts.length <= 1) return path;
  const separators = path.match(/[\\/]/g) ?? [];
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? "";
    const isFinal = i === parts.length - 1;
    out += !isFinal && part.length > 3 ? part.charAt(0) : part;
    if (!isFinal) out += separators[i] ?? "/";
  }
  return out;
}

/** Home directory for display purposes, honoring Windows' `USERPROFILE`. */
export function getHomeDir(): string | undefined {
  return process.env.HOME || process.env.USERPROFILE || undefined;
}

/**
 * Replace a leading home directory with `~`, using path math rather than a string
 * prefix so `/Users/norman2` is not mistaken for a child of `/Users/norman`.
 */
export function formatCwdForDisplay(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  const rel = relative(resolve(home), resolve(cwd));
  const insideHome =
    rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  if (!insideHome) return cwd;
  return rel === "" ? "~" : `~${sep}${rel}`;
}

/** Safe division that returns 0 for non-positive denominators (to avoid Infinity/NaN). */
export function safeDivide(numerator: number, denominatorMs: number): number {
  const sec = denominatorMs / 1000;
  return sec > 0 ? numerator / sec : 0;
}

/** Format a speed value into a colored string with icon and unit. */
export function formatMetric(value: number, unit: string, icon: string, theme: Theme): string {
  const display = value < 5 ? value.toFixed(1) : String(Math.round(value));
  const [r, g, b] = lookupSpeedRgb(value);
  return theme.style(`${icon} ${display}${unit}`, { fg: rgbColor(r, g, b) });
}

export const formatTokens = (n: number): string => {
  if (n >= 1_000_000_000) {
    const b = n / 1_000_000_000;
    return b % 1 === 0 ? `${b}B` : `${b.toFixed(1).replace(/\.0$/, "")}B`;
  }
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return m % 1 === 0 ? `${m}M` : `${m.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return k % 1 === 0 ? `${k}K` : `${k.toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `${n}`;
};

/**
 * Elapsed time with a tenth-of-a-second seconds field, prefixed by minutes, hours
 * and days as the magnitude grows. Every unit is floored from integer components,
 * so the seconds field can never reach 60.
 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const totalSeconds = Math.floor(ms / 1000);
  const seconds = `${totalSeconds % 60}.${Math.floor((ms % 1000) / 100)}s`;
  if (totalSeconds < 60) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (totalSeconds < 3600) return `${minutes}m ${seconds}`;
  const hours = Math.floor(totalSeconds / 3600);
  if (totalSeconds < 86400) return `${hours}h ${minutes % 60}m ${seconds}`;
  const days = Math.floor(totalSeconds / 86400);
  return `${days}d ${hours % 24}h ${minutes % 60}m ${seconds}`;
}

const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Wall-clock time of `ms` in local time at minute resolution, prefixed with the date
 * once it falls on another day so `09:15` can never be read as today's.
 */
export function formatClock(ms: number, nowMs: number): string {
  const then = new Date(ms);
  const now = new Date(nowMs);
  const clock = `${String(then.getHours()).padStart(2, "0")}:${String(then.getMinutes()).padStart(2, "0")}`;
  const month = MONTH_ABBREVIATIONS[then.getMonth()] ?? "";
  if (then.getFullYear() !== now.getFullYear()) {
    return `${month} ${then.getDate()} ${then.getFullYear()} ${clock}`;
  }
  if (then.getMonth() !== now.getMonth() || then.getDate() !== now.getDate()) {
    return `${month} ${then.getDate()} ${clock}`;
  }
  return clock;
}
