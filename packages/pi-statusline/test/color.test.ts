import { describe, expect, it } from "vitest";
import {
  CWD_COLORS,
  clampSpeedIndex,
  hashString,
  hslToRgb,
  lerpRgb,
  lookupSpeedRgb,
  pickCwdColor,
  SPEED_COLORS,
  SPEED_LUT_MAX,
} from "../src/color.js";

describe("hslToRgb", () => {
  it("produces primary colors at full saturation / half lightness", () => {
    expect(hslToRgb(0, 1, 0.5)).toEqual([255, 0, 0]);
    expect(hslToRgb(120, 1, 0.5)).toEqual([0, 255, 0]);
    expect(hslToRgb(240, 1, 0.5)).toEqual([0, 0, 255]);
  });

  it("produces black and white at zero saturation extremes", () => {
    expect(hslToRgb(0, 0, 0)).toEqual([0, 0, 0]);
    expect(hslToRgb(0, 0, 1)).toEqual([255, 255, 255]);
  });
});

describe("hashString", () => {
  it("is deterministic", () => {
    expect(hashString("pi-bakery")).toBe(hashString("pi-bakery"));
  });

  it("is always non-negative", () => {
    for (const s of ["", "a", "abc", "a".repeat(100), "π-statusline"]) {
      expect(hashString(s)).toBeGreaterThanOrEqual(0);
    }
  });

  it("returns the seed for an empty string", () => {
    expect(hashString("")).toBe(5381);
  });

  it("differs for different inputs", () => {
    expect(hashString("a")).not.toBe(hashString("b"));
  });
});

describe("lerpRgb", () => {
  it("returns the endpoints at t=0 and t=1", () => {
    expect(lerpRgb([0, 0, 0], [10, 20, 30], 0)).toEqual([0, 0, 0]);
    expect(lerpRgb([0, 0, 0], [10, 20, 30], 1)).toEqual([10, 20, 30]);
  });

  it("interpolates each channel independently", () => {
    expect(lerpRgb([0, 0, 0], [10, 20, 30], 0.5)).toEqual([5, 10, 15]);
    expect(lerpRgb([180, 50, 50], [190, 160, 40], 0.5)).toEqual([185, 105, 45]);
  });
});

describe("CWD_COLORS palette", () => {
  it("has 64 in-range RGB triples", () => {
    expect(CWD_COLORS).toHaveLength(64);
    for (const [r, g, b] of CWD_COLORS) {
      for (const ch of [r, g, b]) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
    }
  });
});

describe("pickCwdColor", () => {
  it("is deterministic for the same text", () => {
    expect(pickCwdColor("pi-bakery")).toEqual(pickCwdColor("pi-bakery"));
  });

  it("always returns a color from the palette", () => {
    for (const s of ["main", "feature/foo", "pi-bakery", "x"]) {
      expect(CWD_COLORS).toContainEqual(pickCwdColor(s));
    }
  });
});

describe("SPEED_COLORS lookup", () => {
  it("builds exactly SPEED_LUT_MAX + 1 in-range triples", () => {
    expect(SPEED_COLORS).toHaveLength(SPEED_LUT_MAX + 1);
    for (const [r, g, b] of SPEED_COLORS) {
      for (const ch of [r, g, b]) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
    }
  });

  it("returns the dull-red endpoint at 0", () => {
    expect(lookupSpeedRgb(0)).toEqual([180, 50, 50]);
  });

  it("returns the dull-yellow endpoint at the 30 band boundary", () => {
    expect(lookupSpeedRgb(30)).toEqual([190, 160, 40]);
  });

  it("returns the dull-green plateau at and above 150", () => {
    expect(lookupSpeedRgb(150)).toEqual([50, 160, 60]);
    expect(lookupSpeedRgb(SPEED_LUT_MAX)).toEqual([50, 160, 60]);
  });

  it("clamps out-of-range values into the LUT", () => {
    expect(lookupSpeedRgb(-50)).toEqual(lookupSpeedRgb(0));
    expect(lookupSpeedRgb(9999)).toEqual(lookupSpeedRgb(SPEED_LUT_MAX));
  });

  it("rounds fractional values to the nearest index", () => {
    expect(lookupSpeedRgb(29.6)).toBe(SPEED_COLORS[30]);
  });

  it("never emits an escape sequence itself", () => {
    // Colors are RGB triples; the caller renders them through theme.style() so
    // the terminal's color mode is honored.
    for (const rgb of SPEED_COLORS) {
      expect(Array.isArray(rgb)).toBe(true);
    }
  });
});

describe("clampSpeedIndex", () => {
  it("clamps and rounds", () => {
    expect(clampSpeedIndex(-1)).toBe(0);
    expect(clampSpeedIndex(29.4)).toBe(29);
    expect(clampSpeedIndex(29.6)).toBe(30);
    expect(clampSpeedIndex(SPEED_LUT_MAX + 50)).toBe(SPEED_LUT_MAX);
  });
});
