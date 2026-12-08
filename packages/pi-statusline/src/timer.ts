/** Default tick: fast enough that the seconds digit never looks stuck. */
export const DEFAULT_TICK_MS = 800;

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
