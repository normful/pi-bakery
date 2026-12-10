import { describe, expect, it, vi } from "vitest";
import { lookupSpeedRgb } from "../src/color.js";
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
} from "../src/format.js";
import { fg, makeTheme, rgbText } from "./helpers.js";

const theme = makeTheme();

describe("formatTokens", () => {
  it("leaves sub-thousand values untouched", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
  });

  it("formats exact thousands/millions/billions without decimals", () => {
    expect(formatTokens(1_000)).toBe("1K");
    expect(formatTokens(2_000)).toBe("2K");
    expect(formatTokens(1_000_000)).toBe("1M");
    expect(formatTokens(1_000_000_000)).toBe("1B");
  });

  it("formats fractional values with one decimal", () => {
    expect(formatTokens(1_500)).toBe("1.5K");
    expect(formatTokens(2_500_000)).toBe("2.5M");
    expect(formatTokens(1_500_000_000)).toBe("1.5B");
    expect(formatTokens(1_234)).toBe("1.2K");
  });

  it("drops a trailing .0 produced by rounding", () => {
    // 1.04B -> toFixed(1) === "1.0" -> "1B"
    expect(formatTokens(1_040_000_000)).toBe("1B");
  });
});

describe("formatDuration", () => {
  it("formats sub-second as ms", () => {
    expect(formatDuration(0)).toBe("0ms");
    expect(formatDuration(500)).toBe("500ms");
    expect(formatDuration(999)).toBe("999ms");
  });

  it("formats sub-minute as seconds with one decimal", () => {
    expect(formatDuration(1_000)).toBe("1.0s");
    expect(formatDuration(1_500)).toBe("1.5s");
    expect(formatDuration(30_000)).toBe("30.0s");
  });

  it("formats minutes as Mm S.Ss", () => {
    expect(formatDuration(60_000)).toBe("1m 0.0s");
    expect(formatDuration(61_000)).toBe("1m 1.0s");
    expect(formatDuration(61_500)).toBe("1m 1.5s");
    expect(formatDuration(90_000)).toBe("1m 30.0s");
    expect(formatDuration(119_600)).toBe("1m 59.6s");
    expect(formatDuration(3_599_996)).toBe("59m 59.9s");
  });

  it("formats hours as Hh Mm S.Ss", () => {
    expect(formatDuration(3_600_000)).toBe("1h 0m 0.0s");
    expect(formatDuration(3_630_450)).toBe("1h 0m 30.4s");
    expect(formatDuration(5_400_000)).toBe("1h 30m 0.0s");
    expect(formatDuration(23_999_999)).toBe("6h 39m 59.9s");
  });

  it("formats days as Dd Hh Mm S.Ss", () => {
    expect(formatDuration(86_400_000)).toBe("1d 0h 0m 0.0s");
    expect(formatDuration(86_430_450)).toBe("1d 0h 0m 30.4s");
    expect(formatDuration(172_800_000)).toBe("2d 0h 0m 0.0s");
    expect(formatDuration(2_592_000_000)).toBe("30d 0h 0m 0.0s");
  });

  it("never lets a floored unit reach its own base", () => {
    // Regression: 119.6s used to render "1m 60s", and 59.999s rendered "60.0s".
    expect(formatDuration(119_600)).toBe("1m 59.6s");
    expect(formatDuration(59_999)).toBe("59.9s");
    expect(formatDuration(3_599_999)).toBe("59m 59.9s");
    expect(formatDuration(86_399_999)).toBe("23h 59m 59.9s");
  });
});

describe("safeDivide", () => {
  it("divides numerator by denominator expressed in seconds", () => {
    expect(safeDivide(100, 1_000)).toBe(100);
    expect(safeDivide(100, 2_000)).toBe(50);
    expect(safeDivide(0, 1_000)).toBe(0);
  });

  it("returns 0 for zero or negative denominators", () => {
    expect(safeDivide(100, 0)).toBe(0);
    expect(safeDivide(100, -1_000)).toBe(0);
  });
});

describe("formatMetric", () => {
  it("colors through theme.style so the terminal color mode is honored", () => {
    expect(formatMetric(100, "cps", "≡", theme)).toBe(rgbText("≡ 100cps", lookupSpeedRgb(100)));
  });

  it("uses one decimal below 5 and rounding at/above 5", () => {
    expect(formatMetric(2.34, "cps", "⟐", theme)).toBe(rgbText("⟐ 2.3cps", lookupSpeedRgb(2.34)));
    expect(formatMetric(4.9, "cps", "≡", theme)).toBe(rgbText("≡ 4.9cps", lookupSpeedRgb(4.9)));
    expect(formatMetric(5, "cps", "≡", theme)).toBe(rgbText("≡ 5cps", lookupSpeedRgb(5)));
  });
});

describe("colorModelId", () => {
  it("colors the whole ID as syntaxNumber when there is no omni/free", () => {
    expect(colorModelId("gpt-4o", theme)).toBe(fg("syntaxNumber", "gpt-4o"));
  });

  it("highlights omni with syntaxFunction and the rest with syntaxNumber", () => {
    expect(colorModelId("gpt-omni", theme)).toBe(
      fg("syntaxNumber", "gpt-") + fg("syntaxFunction", "omni"),
    );
    expect(colorModelId("omni", theme)).toBe(fg("syntaxFunction", "omni"));
  });

  it("matches omni case-insensitively", () => {
    expect(colorModelId("OMNI-4o", theme)).toBe(
      fg("syntaxFunction", "OMNI") + fg("syntaxNumber", "-4o"),
    );
  });

  it("colors a trailing :free suffix", () => {
    expect(colorModelId("gemini:free", theme)).toBe(
      fg("syntaxNumber", "gemini") + fg("syntaxNumber", ":") + fg("syntaxFunction", "free"),
    );
  });

  it("colors a trailing -free suffix", () => {
    expect(colorModelId("llama-free", theme)).toBe(
      fg("syntaxNumber", "llama") + fg("syntaxNumber", "-") + fg("syntaxFunction", "free"),
    );
  });

  it("combines omni coloring with a trailing free suffix", () => {
    expect(colorModelId("gpt-omni:free", theme)).toBe(
      fg("syntaxNumber", "gpt-") +
        fg("syntaxFunction", "omni") +
        fg("syntaxNumber", ":") +
        fg("syntaxFunction", "free"),
    );
  });
});

describe("truncatePath", () => {
  it("returns empty and root unchanged", () => {
    expect(truncatePath("")).toBe("");
    expect(truncatePath("/")).toBe("/");
  });

  it("abbreviates non-final segments longer than 3 chars", () => {
    expect(truncatePath("/Users/norman/code")).toBe("/U/n/code");
    expect(truncatePath("~/code/pi-bakery")).toBe("~/c/pi-bakery");
  });

  it("keeps short segments and the final segment intact", () => {
    expect(truncatePath("/a/b")).toBe("/a/b");
    expect(truncatePath("/ab/cd/ef")).toBe("/ab/cd/ef");
    expect(truncatePath("short")).toBe("short");
  });

  it("abbreviates Windows paths with backslash separators", () => {
    expect(truncatePath("C:\\Users\\norman\\code")).toBe("C:\\U\\n\\code");
    expect(truncatePath("C:\\a\\b")).toBe("C:\\a\\b");
  });

  it("handles UNC and mixed-separator paths", () => {
    expect(truncatePath("\\\\server\\share\\deep")).toBe("\\\\s\\s\\deep");
    expect(truncatePath("~/code\\pi-bakery")).toBe("~/c\\pi-bakery");
  });
});

describe("splitLastSegment", () => {
  it("splits on the last POSIX separator, keeping it in the prefix", () => {
    expect(splitLastSegment("~/.config/fish")).toEqual({
      prefix: "~/.config/",
      suffix: "fish",
    });
  });

  it("splits a leading-separator path", () => {
    expect(splitLastSegment("/proj")).toEqual({ prefix: "/", suffix: "proj" });
  });

  it("splits on the last Windows separator", () => {
    expect(splitLastSegment("C:\\Users\\norman")).toEqual({
      prefix: "C:\\Users\\",
      suffix: "norman",
    });
  });

  it("returns an empty prefix when there is no separator", () => {
    expect(splitLastSegment("main")).toEqual({ prefix: "", suffix: "main" });
    expect(splitLastSegment("")).toEqual({ prefix: "", suffix: "" });
  });
});

describe("formatCwdForDisplay", () => {
  it("returns the path unchanged when home is unknown", () => {
    expect(formatCwdForDisplay("/proj/app", undefined)).toBe("/proj/app");
    expect(formatCwdForDisplay("/proj/app", "")).toBe("/proj/app");
  });

  it("collapses home itself to ~", () => {
    expect(formatCwdForDisplay("/home/test", "/home/test")).toBe("~");
  });

  it("collapses paths inside home", () => {
    expect(formatCwdForDisplay("/home/test/code/app", "/home/test")).toBe("~/code/app");
  });

  it("does not treat a sibling directory sharing the prefix as inside home", () => {
    // Regression: a plain startsWith() turned /Users/norman2/x into "~2/x".
    expect(formatCwdForDisplay("/home/test2/x", "/home/test")).toBe("/home/test2/x");
    expect(formatCwdForDisplay("/home/tester", "/home/test")).toBe("/home/tester");
  });

  it("leaves paths outside home alone", () => {
    expect(formatCwdForDisplay("/var/log", "/home/test")).toBe("/var/log");
  });
});

describe("getHomeDir", () => {
  it("prefers HOME", () => {
    vi.stubEnv("HOME", "/home/test");
    vi.stubEnv("USERPROFILE", "C:\\Users\\test");
    try {
      expect(getHomeDir()).toBe("/home/test");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("falls back to USERPROFILE on Windows", () => {
    vi.stubEnv("HOME", "");
    vi.stubEnv("USERPROFILE", "C:\\Users\\test");
    try {
      expect(getHomeDir()).toBe("C:\\Users\\test");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns undefined when neither is set", () => {
    vi.stubEnv("HOME", "");
    vi.stubEnv("USERPROFILE", "");
    try {
      expect(getHomeDir()).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("formatClock", () => {
  const at = (y: number, m: number, d: number, h = 0, min = 0) =>
    new Date(y, m, d, h, min).getTime();

  it("shows HH:MM alone on the current local day", () => {
    expect(formatClock(at(2026, 11, 8, 14, 32), at(2026, 11, 8, 23, 59))).toBe("14:32");
  });

  it("zero-pads the hour and the minute", () => {
    expect(formatClock(at(2026, 11, 8, 9, 5), at(2026, 11, 8, 9, 6))).toBe("09:05");
    expect(formatClock(at(2026, 11, 8, 0, 0), at(2026, 11, 8, 0, 1))).toBe("00:00");
  });

  it("adds the date once the response is from another day", () => {
    expect(formatClock(at(2026, 11, 8, 14, 32), at(2026, 11, 9, 1, 0))).toBe("Dec 8 14:32");
    expect(formatClock(at(2026, 0, 1, 23, 58), at(2026, 0, 2, 0, 1))).toBe("Jan 1 23:58");
  });

  it("adds the year when the response is from another year", () => {
    expect(formatClock(at(2025, 11, 8, 14, 32), at(2026, 0, 1, 0, 0))).toBe("Dec 8 2025 14:32");
  });

  it("truncates seconds rather than rounding them into the next minute", () => {
    const last = new Date(2026, 11, 8, 14, 32, 59).getTime();
    expect(formatClock(last, at(2026, 11, 8, 15, 0))).toBe("14:32");
  });
});
