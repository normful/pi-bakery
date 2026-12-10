import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type {
  AgentEndEvent,
  BeforeAgentStartEvent,
  ExtensionAPI,
  ExtensionContext,
  MessageEndEvent,
  MessageStartEvent,
  MessageUpdateEvent,
  ModelSelectEvent,
  SessionCompactEvent,
  SessionShutdownEvent,
  SessionStartEvent,
  ThinkingLevelSelectEvent,
  TurnEndEvent,
  TurnStartEvent,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { safeDivide } from "./format.js";
import {
  renderAboveEditorWidget,
  renderFooter,
  renderLastTurnMetrics,
  renderStreamingMetrics,
} from "./render.js";
import { findLastResponseAt } from "./session.js";
import { createElapsedTimer, createMidnightRepaint } from "./timer.js";
import type { LastTurnAverages, Stats, TurnCounts } from "./types.js";
import { createUsageTracker } from "./usage.js";

// --- Module-level state (owned by the orchestrator; render.ts stays pure) ---

const stats: Stats = {
  // Cached status values for footer
  contextPct: undefined as number | undefined,
  contextTokens: null,
  contextWindow: 0,
  gitBranch: "",
  cwd: process.cwd(),
  // Live elapsed timer (for footer display)
  liveElapsed: undefined as number | undefined,
  // When the last LLM response arrived (for footer display)
  lastResponseAt: null as number | null,
  // Model info for footer
  modelProvider: "",
  modelId: "",
  thinkingLevel: "off" as ThinkingLevel,
  cachedUsage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
};

const turnCounts: TurnCounts = {
  answerCharCount: 0,
  thinkingCharCount: 0,
  toolcallCharCount: 0,
  phaseCharCount: 0,
  streamPhase: null,
  phaseStartMs: 0,
};

const lastTurnAverages: LastTurnAverages = {
  avgAnswerCps: null,
  avgThinkingCps: null,
  avgToolcallCps: null,
};

// Simple stream start timestamp for CPS calculation
let streamStartMs = 0;

// Captured from the widget/footer factory; the repaint tick needs it because the
// host TUI has no idle render loop of its own.
let footerTui: TUI | undefined;

const usageTracker = createUsageTracker();

const timer = createElapsedTimer({
  onElapsed: (elapsedMs) => {
    stats.liveElapsed = elapsedMs;
  },
  requestRender: () => footerTui?.requestRender(),
});

// One frame per day, so the footer's response clock gains its date at midnight even
// while the session sits untouched.
const midnightRepaint = createMidnightRepaint({
  requestRender: () => footerTui?.requestRender(),
});

/** Update cached context stats from a live ctx (called from event handlers only, not from render). */
function updateContextStats(ctx: ExtensionContext) {
  const cu = ctx.getContextUsage?.();
  if (cu) {
    stats.contextPct = cu.percent;
    stats.contextTokens = cu.tokens;
    stats.contextWindow = cu.contextWindow;
  }
  // Leaf id is a complete staleness signal: the session is append-only and every
  // append moves the leaf, so a repaint never re-sums the whole session.
  stats.cachedUsage = usageTracker.get(ctx.sessionManager.getLeafId(), () =>
    ctx.sessionManager.getEntries(),
  );
}

function resetStreamCounts() {
  turnCounts.answerCharCount = 0;
  turnCounts.thinkingCharCount = 0;
  turnCounts.toolcallCharCount = 0;
  turnCounts.phaseCharCount = 0;
  turnCounts.streamPhase = null;
  turnCounts.phaseStartMs = 0;
}

function beginPhase(phase: "thinking" | "text" | "toolcall") {
  turnCounts.streamPhase = phase;
  turnCounts.phaseStartMs = Date.now();
  turnCounts.phaseCharCount = 0;
}

export default function init(pi: ExtensionAPI) {
  pi.on("before_agent_start", (_event: BeforeAgentStartEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;

    timer.start();
    // Don't show the previous run's total while the new run warms up.
    stats.liveElapsed = undefined;
  });

  pi.on("turn_start", (_event: TurnStartEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    updateContextStats(ctx);
    // Start the repaint tick so the footer's elapsed timer keeps moving.
    timer.resumeTicking();
  });

  pi.on("turn_end", (_event: TurnEndEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    timer.pauseTicking();
    stats.liveElapsed = undefined;
    resetStreamCounts();
    updateContextStats(ctx);
  });

  pi.on("agent_end", (_event: AgentEndEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    timer.pauseTicking();
    stats.liveElapsed = timer.elapsed();
  });

  pi.on("session_compact", (_event: SessionCompactEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    // Context usage goes unknown right after compaction; refresh so the footer
    // stops showing the pre-compaction percentage.
    updateContextStats(ctx);
  });

  pi.on("session_shutdown", (_event: SessionShutdownEvent, _ctx: ExtensionContext) => {
    timer.reset();
    midnightRepaint.stop();
    stats.liveElapsed = undefined;
    stats.lastResponseAt = null;
    streamStartMs = 0;
    resetStreamCounts();
    lastTurnAverages.avgAnswerCps = null;
    lastTurnAverages.avgThinkingCps = null;
    lastTurnAverages.avgToolcallCps = null;
  });

  // --- CPS tracking ---

  pi.on("message_start", (event: MessageStartEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    if (event.message?.role === "assistant") {
      lastTurnAverages.avgAnswerCps = null;
      lastTurnAverages.avgThinkingCps = null;
      lastTurnAverages.avgToolcallCps = null;
      resetStreamCounts();
      streamStartMs = Date.now();
    }
  });

  pi.on("message_update", (event: MessageUpdateEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    const ev = event.assistantMessageEvent;
    if (ev?.type === "thinking_start") {
      beginPhase("thinking");
    }
    if (ev?.type === "text_start") {
      beginPhase("text");
    }
    if (ev?.type === "toolcall_start") {
      beginPhase("toolcall");
    }
    if (ev?.type === "text_delta") {
      turnCounts.answerCharCount += ev.delta.length;
      turnCounts.phaseCharCount += ev.delta.length;
    }
    if (ev?.type === "thinking_delta") {
      turnCounts.thinkingCharCount += ev.delta.length;
      turnCounts.phaseCharCount += ev.delta.length;
    }
    if (ev?.type === "toolcall_delta") {
      turnCounts.toolcallCharCount += ev.delta.length;
      turnCounts.phaseCharCount += ev.delta.length;
    }
  });

  pi.on("message_end", (event: MessageEndEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    if (event.message?.role === "assistant") {
      // Stamped here so an idle chat can be judged stale at a glance.
      stats.lastResponseAt = Date.now();
      if (streamStartMs > 0) {
        const elapsedMs = Date.now() - streamStartMs;
        if (elapsedMs > 0) {
          lastTurnAverages.avgAnswerCps = safeDivide(turnCounts.answerCharCount, elapsedMs);
          lastTurnAverages.avgThinkingCps = safeDivide(turnCounts.thinkingCharCount, elapsedMs);
          lastTurnAverages.avgToolcallCps = safeDivide(turnCounts.toolcallCharCount, elapsedMs);
        }
        streamStartMs = 0;
        // Clear the phase so the live readout doesn't decay towards zero after the
        // message finishes.
        resetStreamCounts();
      }
    }
    // Tool results and compaction entries carry usage too; refresh so cost and the
    // token ratios track every LLM call rather than only turn boundaries.
    updateContextStats(ctx);
  });

  pi.on("session_start", (_event: SessionStartEvent, ctx: ExtensionContext) => {
    // event.reason: "startup" | "reload" | "new" | "resume" | "fork"
    // event.previousSessionFile: set for "new", "resume", "fork"
    if (!ctx.hasUI) return;

    // Hide the built-in working row and its spinner once per session: the footer
    // carries the elapsed timer instead, and an empty frame list also stops the
    // loader's own animation tick.
    ctx.ui.setWorkingVisible(false);
    ctx.ui.setWorkingIndicator({ frames: [] });

    // Reset stats
    stats.cachedUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
    updateContextStats(ctx);
    // A resumed session already holds responses; seed the clock from the transcript so
    // a chat abandoned hours ago reads as stale the moment it reopens.
    stats.lastResponseAt = findLastResponseAt(ctx.sessionManager.getEntries());
    stats.gitBranch = "";
    stats.cwd = ctx.cwd;
    stats.modelProvider = String(ctx.model?.provider ?? "");
    stats.modelId = String(ctx.model?.id ?? "");
    stats.thinkingLevel = pi.getThinkingLevel();

    // Reset timer state
    timer.reset();
    stats.liveElapsed = undefined;
    resetStreamCounts();

    ctx.ui.setWidget("widget-above", (tui, theme) => {
      footerTui = tui;
      const renderStats = stats;

      return {
        dispose: undefined,
        invalidate() {},
        render(w: number): string[] {
          return renderAboveEditorWidget(w, theme, renderStats);
        },
      };
    });

    midnightRepaint.start();

    ctx.ui.setFooter((tui, theme, footerData) => {
      footerTui = tui;
      // Initialize git branch from footerData
      stats.gitBranch = footerData.getGitBranch() ?? "";

      const unsubBranch = footerData.onBranchChange(() => {
        stats.gitBranch = footerData.getGitBranch() ?? "";
        // Nothing else requests a frame when the branch changes.
        tui.requestRender();
      });

      return {
        dispose: unsubBranch,
        invalidate() {},
        render(width: number): string[] {
          // Compute live metric parts at render time from orchestrator-owned state.
          const now = Date.now();
          const metricParts = [
            ...renderStreamingMetrics(theme, turnCounts, now),
            ...renderLastTurnMetrics(theme, lastTurnAverages),
          ];
          return renderFooter(
            width,
            theme,
            stats,
            metricParts,
            [...footerData.getExtensionStatuses()],
            now,
          );
        },
      };
    });
  });

  // Listen for model changes to update the widget
  pi.on("model_select", (event: ModelSelectEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;

    stats.modelProvider = String(event.model?.provider ?? ctx.model?.provider ?? "");
    stats.modelId = String(event.model?.id ?? ctx.model?.id ?? "");
  });

  // Listen for thinking level changes to update the widget
  pi.on("thinking_level_select", (event: ThinkingLevelSelectEvent, ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;

    stats.thinkingLevel = event.level ?? pi.getThinkingLevel();
  });
}
