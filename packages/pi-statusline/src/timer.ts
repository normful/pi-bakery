/**
 * Default tick. The TUI coalesces frames to one per 16 ms, and a tick whose text is
 * unchanged emits no terminal write at all, so this is a display-smoothness choice
 * rather than a cost one.
 */
export const DEFAULT_TICK_MS = 250;

export interface ElapsedTimerOptions {
  /** Receives the elapsed milliseconds since `start()`. */
  onElapsed(elapsedMs: number): void;
  /** Called right after `onElapsed` so the host repaints with the new value. */
  requestRender(): void;
  now?(): number;
  tickMs?: number;
}

export interface ElapsedTimer {
  /** Reset the clock to now and begin ticking. */
  start(): void;
  /** Begin ticking against the existing clock (no-op if already ticking). */
  resumeTicking(): void;
  /** Stop ticking but keep the clock, so `elapsed()` still reports the total. */
  pauseTicking(): void;
  /** Stop ticking and clear the clock. */
  reset(): void;
  /** Milliseconds since `start()`, or undefined when no run has started. */
  elapsed(): number | undefined;
  isTicking(): boolean;
}

/**
 * Elapsed-time clock plus its repaint tick. The host TUI has no idle render loop,
 * so a timer that only mutates a variable never reaches the screen — every tick
 * must request a render.
 */
export function createElapsedTimer(options: ElapsedTimerOptions): ElapsedTimer {
  const now = options.now ?? Date.now;
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  let startedAt: number | null = null;
  let handle: ReturnType<typeof setInterval> | null = null;

  const stopTicking = () => {
    if (handle !== null) {
      clearInterval(handle);
      handle = null;
    }
  };

  const elapsed = () => (startedAt === null ? undefined : now() - startedAt);

  return {
    start() {
      stopTicking();
      startedAt = now();
    },
    resumeTicking() {
      if (startedAt === null || handle !== null) return;
      handle = setInterval(() => {
        const ms = elapsed();
        if (ms === undefined) return;
        options.onElapsed(ms);
        options.requestRender();
      }, tickMs);
      // Same as the host's own animation loops: never keep the process alive just
      // to repaint a clock.
      handle.unref?.();
    },
    pauseTicking() {
      stopTicking();
    },
    reset() {
      stopTicking();
      startedAt = null;
    },
    elapsed,
    isTicking() {
      return handle !== null;
    },
  };
}

export interface MidnightRepaintOptions {
  /** Repaint the footer, so a response clock that just crossed midnight gains its date. */
  requestRender(): void;
}

export interface MidnightRepaint {
  /** Schedule the next rollover. Repeated calls do not stack timers. */
  start(): void;
  stop(): void;
}

/**
 * Milliseconds from `now` to the next local midnight. `setHours(24, 0, 0, 0)` rolls
 * to tomorrow at 00:00 in local time, so month ends and DST shifts need no arithmetic.
 */
export function msUntilNextLocalMidnight(now: number): number {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  // A backwards clock jump must not turn this into a spin.
  return Math.max(1_000, next.getTime() - now);
}

/**
 * One frame per day. Without it, a footer showing `22:12` keeps that shape past
 * midnight — no idle render loop exists to notice the day changed — until a
 * keystroke happens to repaint it.
 */
export function createMidnightRepaint(options: MidnightRepaintOptions): MidnightRepaint {
  let handle: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (handle !== null) {
      clearTimeout(handle);
      handle = null;
    }
  };

  function schedule(): void {
    handle = setTimeout(() => {
      handle = null;
      options.requestRender();
      schedule();
    }, msUntilNextLocalMidnight(Date.now()));
    handle.unref?.();
  }

  return {
    start() {
      if (handle === null) schedule();
    },
    stop,
  };
}
