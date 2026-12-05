/**
 * Tests for the bash log preview: what a call shows of its log, and what it reports as left out.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatPreview, readLogPreview, readLogTail, stripFormatting } from "../src/preview.js";

async function withLog(content: string, run: (logPath: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "pi-bash-preview-"));
  const logPath = join(dir, "1-test.log");
  await writeFile(logPath, content);
  try {
    await run(logPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Whether an escape in `text` is only half a sequence, which would show as a stray `[1;33m`. */
function hasHalfSequence(text: string): boolean {
  const escapes = (text.match(/\x1b/g) ?? []).length;
  const colors = (text.match(/\x1b\[[0-9;:]*m/g) ?? []).length;
  return escapes !== colors;
}

function numberedLines(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");
}

describe("readLogPreview", () => {
  it("previews a missing log as empty", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pi-bash-preview-"));
    try {
      const preview = await readLogPreview(join(dir, "missing.log"));
      expect(preview.head).toBe("");
      expect(preview.truncated).toBe(false);
      expect(preview.totalLines).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("shows a short log whole", async () => {
    await withLog("one\ntwo\nthree\n", async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.head).toBe("one\ntwo\nthree");
      expect(preview.tail).toBeUndefined();
      expect(preview.truncated).toBe(false);
      expect(preview.totalLines).toBe(3);
      expect(preview.omittedLines).toBe(0);
    });
  });

  it("fits 800 lines without a tail", async () => {
    await withLog(numberedLines(800), async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(false);
      expect(preview.tail).toBeUndefined();
      expect(preview.head.split("\n")).toHaveLength(800);
    });
  });

  it("keeps 400 head and 400 tail of 2000 lines, and counts the omitted 1200", async () => {
    await withLog(numberedLines(2000), async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(preview.head.split("\n")[0]).toBe("line 1");
      expect(preview.head.split("\n").at(-1)).toBe("line 400");
      expect(preview.tail?.split("\n")[0]).toBe("line 1601");
      expect(preview.tail?.split("\n").at(-1)).toBe("line 2000");
      expect(preview.omittedLines).toBe(1200);
      expect(preview.totalLines).toBe(2000);
    });
  });

  it("turns few long lines over the byte budget into one truncated head view", async () => {
    const longLine = "x".repeat(1024);
    const content = Array.from({ length: 100 }, () => longLine).join("\n");
    await withLog(content, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(preview.tail).toBeUndefined();
      expect(preview.head.length).toBeLessThanOrEqual(50 * 1024);
      expect(preview.omittedLines ?? 0).toBeGreaterThan(0);
      expect(preview.totalLines).toBe(100);
    });
  });

  it("cuts a first line longer than the byte budget", async () => {
    await withLog(`${"y".repeat(60_000)}\nsecond`, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(preview.tail).toBeUndefined();
      expect(Buffer.byteLength(preview.head)).toBe(50 * 1024);
      expect(preview.omittedLines).toBe(1);
      expect(preview.totalLines).toBe(2);
    });
  });

  it("cuts a tail line that alone is longer than its budget", async () => {
    const content = [
      ...Array.from({ length: 801 }, (_, index) => `line ${index + 1}`),
      "z".repeat(30_000),
    ].join("\n");
    await withLog(content, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(Buffer.byteLength(preview.tail ?? "")).toBe(25 * 1024);
      expect(preview.totalLines).toBe(802);
    });
  });

  it("stops collecting the tail when that side runs out of bytes", async () => {
    const longLines = Array.from({ length: 200 }, (_, index) => `long ${index} ${"w".repeat(190)}`);
    const content = [
      ...Array.from({ length: 1601 }, (_, index) => `line ${index + 1}`),
      ...longLines,
    ].join("\n");
    await withLog(content, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      // Fewer than the 400 lines it would keep, because 400 of them would not fit the bytes.
      expect(preview.tail?.split("\n").length).toBeLessThan(400);
      expect(preview.tail?.endsWith(longLines.at(-1) ?? "")).toBe(true);
    });
  });

  it("previews a log past the whole-scan limit from its two ends", async () => {
    // 1M lines of 10 bytes: the file is larger than the 8MB scan limit, so it is read in chunks.
    await withLog("line line\n".repeat(1_000_000), async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(preview.head.startsWith("line line")).toBe(true);
      expect(preview.tail?.endsWith("line line")).toBe(true);
      // The totals are unknown for a file this large: counting them would mean reading it whole.
      expect(preview.omittedLines).toBeUndefined();
      expect(preview.totalLines).toBeUndefined();
    });
  });

  it("drops the control characters and shows nothing when they are all there is", async () => {
    await withLog("\x01\x02\x1b\x07", async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.head).toBe("");
      expect(preview.truncated).toBe(false);
      expect(preview.totalLines).toBe(0);
    });
  });
});

describe("terminal control in a log", () => {
  it("keeps the colors a command wrote, so the row can show them", async () => {
    const colored = [
      "\x1b[1;33mdiff --git i/w w/w\x1b[m",
      "\x1b[38;2;238;130;238m@@ -4,4 +4,4 @@\x1b[m",
      " plain",
    ].join("\n");
    await withLog(`${colored}\n`, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.head).toBe(colored);
      expect(preview.truncated).toBe(false);
    });
  });

  it("drops the escapes that move the cursor, erase, or title the window", async () => {
    await withLog(
      "\x1b[2J\x1b[1;1H\x1b]0;a title\x07\x1b[?25lhi\x1b[?25h\x1b[K\n",
      async (logPath) => {
        expect((await readLogPreview(logPath)).head).toBe("hi");
      },
    );
  });

  it("drops a hyperlink and keeps the text it carried", async () => {
    await withLog("\x1b]8;;https://example.com\x07link\x1b]8;;\x07\n", async (logPath) => {
      expect((await readLogPreview(logPath)).head).toBe("link");
    });
  });

  it("drops a character set designation the shell wrote", async () => {
    await withLog("\x1b(Bplain\n", async (logPath) => {
      expect((await readLogPreview(logPath)).head).toBe("plain");
    });
  });

  it("drops an escape the log cut short, with the rest of its line", async () => {
    await withLog("before\x1b[38;2;23\nafter\n", async (logPath) => {
      expect((await readLogPreview(logPath)).head).toBe("before\nafter");
    });
  });

  it("cuts a long line of colored output without leaving half a sequence", async () => {
    // 12 bytes per unit: the 50 KiB head budget lands inside one, so the cut snaps to a whole unit.
    const line = "\x1b[31mred\x1b[m ".repeat(6_000);
    await withLog(`${line}\nlast\n`, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(hasHalfSequence(preview.head)).toBe(false);
      expect(Buffer.byteLength(preview.head)).toBeLessThanOrEqual(50 * 1024);
      expect(Buffer.byteLength(preview.head)).toBeGreaterThan(50 * 1024 - 12);
      expect(stripFormatting(preview.head)).toMatch(/^red /);
    });
  });

  it("cuts a tail line of colored output without starting inside a sequence", async () => {
    const content = [numberedLines(801), "\x1b[31mred\x1b[m ".repeat(2_307)].join("\n");
    await withLog(`${content}\n`, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.truncated).toBe(true);
      expect(hasHalfSequence(preview.tail ?? "")).toBe(false);
      expect(Buffer.byteLength(preview.tail ?? "")).toBeLessThanOrEqual(25 * 1024);
      expect(stripFormatting(preview.tail ?? "")).toMatch(/^ ?red/);
    });
  });

  it("keeps no half sequence where the head chunk of a huge log ends", async () => {
    // 32700 short lines fill 65400 bytes, so the 64 KiB head chunk cuts the escape in the next line.
    const straddling = `${"b".repeat(130)}\x1b[38;2;1;2;3m tail`;
    const content = `${"a\n".repeat(32_700)}${straddling}\n${"c\n".repeat(5_000_000)}`;
    await withLog(content, async (logPath) => {
      const preview = await readLogPreview(logPath);
      expect(preview.head).not.toContain("\x1b");
      expect(preview.head).not.toMatch(/\[[0-9;]*m/);
      expect(preview.tail?.startsWith("c")).toBe(true);
    });
  });
});

describe("readLogTail", () => {
  it("returns the last lines of a growing log", async () => {
    await withLog(numberedLines(50), async (logPath) => {
      expect(await readLogTail(logPath, 3)).toBe("line 48\nline 49\nline 50");
    });
  });

  it("keeps no half sequence where a live read starts inside the file", async () => {
    // The last 8 KiB of this log starts two bytes into the first color sequence.
    const content = `${"a".repeat(8_189)}\x1b[31mb\n\x1b[32msecond\x1b[m\n`;
    await withLog(content, async (logPath) => {
      expect(await readLogTail(logPath, 5)).toBe("\x1b[32msecond\x1b[m");
    });
  });

  it("drops the sequence remains a live read of one long line starts in", async () => {
    // One line, so there is no newline to cut at: the remains of the sequence go instead.
    const content = `${"a".repeat(10_000)}\x1b[31m${"b".repeat(8_189)}`;
    await withLog(content, async (logPath) => {
      expect(await readLogTail(logPath, 5)).toBe("b".repeat(8_189));
    });
  });

  it("drops the partial first line when the read starts inside the file", async () => {
    const content = Array.from({ length: 1000 }, (_, index) => `line ${index + 1}`).join("\n");
    await withLog(content, async (logPath) => {
      // 1000 lines are past the 8KB the live read takes, so its first line is a fragment.
      expect(await readLogTail(logPath, 2)).toBe("line 999\nline 1000");
    });
  });

  it("returns nothing for a missing log", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pi-bash-preview-"));
    try {
      expect(await readLogTail(join(dir, "missing.log"), 3)).toBe("");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("stripFormatting", () => {
  it("removes the color and keeps the text", async () => {
    expect(
      stripFormatting(
        "\x1b[1;33mdiff --git i/w w/w\x1b[m\n\x1b[38;2;238;130;238m@@ -4,4 +4,4 @@\x1b[m",
      ),
    ).toBe("diff --git i/w w/w\n@@ -4,4 +4,4 @@");
  });

  it("leaves text that carries no formatting as it is", () => {
    expect(stripFormatting("plain\ntext")).toBe("plain\ntext");
  });
});

describe("formatPreview", () => {
  it("shows head, a marker and tail when truncated", async () => {
    await withLog(numberedLines(2000), async (logPath) => {
      const text = formatPreview(await readLogPreview(logPath));
      expect(text.startsWith("line 1\n")).toBe(true);
      expect(text.includes("... 1200 lines omitted ...")).toBe(true);
      expect(text.endsWith("line 2000")).toBe(true);
    });
  });

  it("formats a truncated preview without a tail as head and marker", () => {
    expect(formatPreview({ head: "first", truncated: true })).toBe("first\n...");
  });

  it("formats an empty log as no output", () => {
    expect(formatPreview({ head: "", truncated: false })).toBe("(no output)");
  });
});
