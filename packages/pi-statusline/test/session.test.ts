import { describe, expect, it } from "vitest";
import { findLastResponseAt } from "../src/session.js";

const at = (iso: string) => iso;

function assistant(timestamp: string) {
  return { type: "message", timestamp, message: { role: "assistant" } };
}

describe("findLastResponseAt", () => {
  it("returns null for a session with no entries", () => {
    expect(findLastResponseAt([])).toBeNull();
  });

  it("returns null when the session holds no assistant message yet", () => {
    expect(
      findLastResponseAt([
        { type: "message", timestamp: at("2026-12-08T05:00:00.000Z"), message: { role: "user" } },
        {
          type: "message",
          timestamp: at("2026-12-08T05:00:01.000Z"),
          message: { role: "toolResult" },
        },
      ]),
    ).toBeNull();
  });

  it("returns the parsed timestamp of the last assistant message", () => {
    const out = findLastResponseAt([
      assistant(at("2026-12-08T05:00:00.000Z")),
      { type: "message", timestamp: at("2026-12-08T05:00:01.000Z"), message: { role: "user" } },
      assistant(at("2026-12-08T06:30:00.000Z")),
    ]);
    expect(out).toBe(Date.parse("2026-12-08T06:30:00.000Z"));
  });

  it("ignores non-message entries that carry a newer timestamp", () => {
    const out = findLastResponseAt([
      assistant(at("2026-12-08T05:00:00.000Z")),
      { type: "usage", timestamp: at("2026-12-08T07:00:00.000Z") },
      { type: "compaction", timestamp: at("2026-12-08T08:00:00.000Z") },
    ]);
    expect(out).toBe(Date.parse("2026-12-08T05:00:00.000Z"));
  });

  it("skips an unparseable timestamp and falls back to an earlier response", () => {
    const out = findLastResponseAt([
      assistant(at("2026-12-08T05:00:00.000Z")),
      { type: "message", timestamp: "not a date", message: { role: "assistant" } },
    ]);
    expect(out).toBe(Date.parse("2026-12-08T05:00:00.000Z"));
  });

  it("skips an assistant entry with no timestamp", () => {
    const out = findLastResponseAt([
      assistant(at("2026-12-08T05:00:00.000Z")),
      { type: "message", message: { role: "assistant" } },
    ]);
    expect(out).toBe(Date.parse("2026-12-08T05:00:00.000Z"));
  });
});
