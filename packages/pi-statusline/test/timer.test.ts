import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createElapsedTimer,
  createMidnightRepaint,
  DEFAULT_TICK_MS,
  msUntilNextLocalMidnight,
} from "../src/timer.js";

describe("createElapsedTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports undefined elapsed before start", () => {
    const timer = createElapsedTimer({ onElapsed: vi.fn(), requestRender: vi.fn() });
    expect(timer.elapsed()).toBeUndefined();
    expect(timer.isTicking()).toBe(false);
  });

  it("does not tick until ticking resumes", () => {
    const onElapsed = vi.fn();
    const requestRender = vi.fn();
    const timer = createElapsedTimer({ onElapsed, requestRender });

    timer.start();
    vi.advanceTimersByTime(DEFAULT_TICK_MS * 2);
    expect(onElapsed).not.toHaveBeenCalled();
    expect(timer.elapsed()).toBe(DEFAULT_TICK_MS * 2);
  });

  it("requests a render on every tick", () => {
    // Regression: the interval used to mutate a variable without asking the TUI
    // for a frame, so the timer only moved when something else repainted.
    const onElapsed = vi.fn();
    const requestRender = vi.fn();
    const timer = createElapsedTimer({ onElapsed, requestRender });

    timer.start();
    timer.resumeTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS * 3);

    expect(requestRender).toHaveBeenCalledTimes(3);
    expect(onElapsed.mock.calls).toEqual([
      [DEFAULT_TICK_MS],
      [DEFAULT_TICK_MS * 2],
      [DEFAULT_TICK_MS * 3],
    ]);
  });

  it("is idempotent when resumeTicking is called repeatedly", () => {
    const requestRender = vi.fn();
    const timer = createElapsedTimer({ onElapsed: vi.fn(), requestRender });

    timer.start();
    timer.resumeTicking();
    timer.resumeTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS);
    expect(requestRender).toHaveBeenCalledTimes(1);
  });

  it("pauses ticking but keeps the clock so the total survives agent_end", () => {
    const requestRender = vi.fn();
    const timer = createElapsedTimer({ onElapsed: vi.fn(), requestRender });

    timer.start();
    timer.resumeTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS);
    timer.pauseTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS * 5);

    expect(requestRender).toHaveBeenCalledTimes(1);
    expect(timer.isTicking()).toBe(false);
    expect(timer.elapsed()).toBe(DEFAULT_TICK_MS * 6);
  });

  it("resumes ticking against the existing clock", () => {
    const onElapsed = vi.fn();
    const timer = createElapsedTimer({ onElapsed, requestRender: vi.fn() });

    timer.start();
    vi.advanceTimersByTime(DEFAULT_TICK_MS * 2);
    timer.resumeTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS);

    expect(onElapsed).toHaveBeenCalledWith(DEFAULT_TICK_MS * 3);
  });

  it("restarts the clock on start() without leaking a previous interval", () => {
    const requestRender = vi.fn();
    const timer = createElapsedTimer({ onElapsed: vi.fn(), requestRender });

    timer.start();
    timer.resumeTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS * 2);

    timer.start();
    timer.resumeTicking();
    const before = requestRender.mock.calls.length;
    vi.advanceTimersByTime(DEFAULT_TICK_MS);
    expect(requestRender.mock.calls.length - before).toBe(1);
    expect(timer.elapsed()).toBe(DEFAULT_TICK_MS);
  });

  it("reset clears both the interval and the clock", () => {
    const requestRender = vi.fn();
    const timer = createElapsedTimer({ onElapsed: vi.fn(), requestRender });

    timer.start();
    timer.resumeTicking();
    vi.advanceTimersByTime(DEFAULT_TICK_MS);
    timer.reset();
    vi.advanceTimersByTime(DEFAULT_TICK_MS * 4);

    expect(timer.elapsed()).toBeUndefined();
    expect(timer.isTicking()).toBe(false);
    expect(requestRender).toHaveBeenCalledTimes(1);
  });

  it("unrefs the tick so an idle process can still exit", () => {
    const unref = vi.fn();
    const intervalSpy = vi
      .spyOn(globalThis, "setInterval")
      .mockReturnValue({ unref } as unknown as ReturnType<typeof setInterval>);
    try {
      const timer = createElapsedTimer({ onElapsed: vi.fn(), requestRender: vi.fn() });
      timer.start();
      timer.resumeTicking();
      expect(unref).toHaveBeenCalledTimes(1);
      // Only on creation; a repeat resume must not spawn a second interval.
      timer.resumeTicking();
      expect(unref).toHaveBeenCalledTimes(1);
    } finally {
      intervalSpy.mockRestore();
    }
  });

  it("defaults to a sub-second tick", () => {
    // The display carries a tenth of a second, so 800 ms made it look stuck.
    expect(DEFAULT_TICK_MS).toBeLessThanOrEqual(250);
  });

  it("honors a custom tick interval and clock", () => {
    const onElapsed = vi.fn();
    let now = 5_000;
    const timer = createElapsedTimer({
      onElapsed,
      requestRender: vi.fn(),
      now: () => now,
      tickMs: 250,
    });

    timer.start();
    timer.resumeTicking();
    now += 250;
    vi.advanceTimersByTime(250);
    expect(onElapsed).toHaveBeenCalledWith(250);
  });
});

describe("msUntilNextLocalMidnight", () => {
  it("measures the remainder of the current local day", () => {
    const now = new Date(2026, 11, 8, 22, 12).getTime();
    expect(msUntilNextLocalMidnight(now)).toBe(108 * 60 * 1000);
  });

  it("rolls a full day when the clock is already at midnight", () => {
    const now = new Date(2026, 11, 8, 0, 0).getTime();
    expect(msUntilNextLocalMidnight(now)).toBe(24 * 60 * 60 * 1000);
  });

  it("rolls across a month boundary", () => {
    const now = new Date(2026, 11, 31, 23, 0).getTime();
    expect(msUntilNextLocalMidnight(now)).toBe(60 * 60 * 1000);
  });

  it("floors a sub-second remainder so the timer cannot spin", () => {
    const now = new Date(2026, 11, 8, 23, 59, 59, 500).getTime();
    expect(msUntilNextLocalMidnight(now)).toBe(1_000);
  });
});

describe("createMidnightRepaint", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 8, 22, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("repaints once the local day rolls over", () => {
    const requestRender = vi.fn();
    const repaint = createMidnightRepaint({ requestRender });

    repaint.start();
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(requestRender).not.toHaveBeenCalled();

    vi.advanceTimersByTime(48 * 60 * 1000);
    expect(requestRender).toHaveBeenCalledTimes(1);
  });

  it("reschedules for the following midnight", () => {
    const requestRender = vi.fn();
    const repaint = createMidnightRepaint({ requestRender });

    repaint.start();
    vi.advanceTimersByTime(3 * 24 * 60 * 60 * 1000);
    expect(requestRender).toHaveBeenCalledTimes(3);
  });

  it("does not stack timers when start is called repeatedly", () => {
    const requestRender = vi.fn();
    const repaint = createMidnightRepaint({ requestRender });

    repaint.start();
    repaint.start();
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    expect(requestRender).toHaveBeenCalledTimes(1);
  });

  it("stop cancels the pending repaint", () => {
    const requestRender = vi.fn();
    const repaint = createMidnightRepaint({ requestRender });

    repaint.start();
    repaint.stop();
    vi.advanceTimersByTime(48 * 60 * 60 * 1000);
    expect(requestRender).not.toHaveBeenCalled();
  });

  it("restarts after stop", () => {
    const requestRender = vi.fn();
    const repaint = createMidnightRepaint({ requestRender });

    repaint.start();
    repaint.stop();
    repaint.start();
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    expect(requestRender).toHaveBeenCalledTimes(1);
  });

  it("unrefs the timeout so an idle process can still exit", () => {
    const unref = vi.fn();
    const timeoutSpy = vi
      .spyOn(globalThis, "setTimeout")
      .mockReturnValue({ unref } as unknown as ReturnType<typeof setTimeout>);
    try {
      const repaint = createMidnightRepaint({ requestRender: vi.fn() });
      repaint.start();
      expect(unref).toHaveBeenCalledTimes(1);
      repaint.start();
      expect(unref).toHaveBeenCalledTimes(1);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
