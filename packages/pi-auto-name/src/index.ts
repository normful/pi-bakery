// index.ts — entry point: event wiring + orchestration.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "./config.js";
import { withoutAudio } from "./audio.js";
import { createState, restoreProvenance, type RenameState } from "./state.js";
import { canReplace, handleSessionInfoChanged, reconcileProvenanceOnStart } from "./ownership.js";
import { buildContext, type NamingContext } from "./context.js";
import {
  generateNames,
  resolveModel,
  UI_RENAME_TIMEOUT_MS,
  type GenerateFailureReason,
  type GenerateNamesResult,
  type NamingSession,
} from "./naming.js";
import { collectExistingSessionNames } from "./dedup.js";
import { applySessionName, logSurfacesEnv, syncSurfaces, windowNameForSync } from "./surfaces.js";
import { debug, initDebug } from "./debug.js";

type RenameFailureReason = string;

/**
 * Everything a rename run needs from the event context, captured synchronously
 * after the generation guard and before the naming pipeline yields, so the
 * deferred flow never touches a stale-guarded ctx getter.
 */
interface PreparedRename {
  /**
   * The pure generation signal at prepare time. Aborted on session_shutdown
   * and superseded by the re-mint on session_start, so post-step checks
   * against it detect a replaced session. Deliberately NOT the combined
   * fetch signal (NamingSession.signal), which can abort for non-replacement
   * reasons.
   */
  generation: AbortSignal;
  state: RenameState;
  c: Config;
  currentName: string | undefined;
  context: NamingContext;
  cwd: string;
  sessionFile: string | undefined;
  session: NamingSession;
}

/**
 * Options for a rename run. `currentInput` carries the in-progress user turn
 * — only the `input` handler sets it (it fires before pi appends the
 * message); `agent_settled` handlers leave it unset and read the transcript.
 */
interface RenameOptions {
  timeoutMs?: number;
  currentInput?: string;
  manual?: boolean;
}

/**
 * The signal a rename fetch runs with: the event ctx's signal when pi
 * provides one, combined with the generation signal so a session
 * replacement/reload preempts the fetch. ctx.signal is expected to be
 * undefined at both registered triggers (they fire while idle), in which
 * case the generation signal alone applies.
 */
function namingSignal(ctxSignal: AbortSignal | undefined, generation: AbortSignal): AbortSignal {
  if (!ctxSignal) return generation;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([ctxSignal, generation]);
  return ctxSignal;
}

export default function (pi: ExtensionAPI): void {
  // NB: no action calls (appendEntry / registerEntryRenderer / ...) here — during
  // extension loading the runtime actions are throwing stubs. initDebug only
  // stores pi; the first gated debug() call (from an event handler) registers
  // the renderer and appends entries.
  initDebug(pi);
  let state: RenameState = createState();
  let cfg: Config | undefined;
  /**
   * Per-generation abort controller. Aborted on `session_shutdown` — every
   * replacement path (reload/new/resume/fork/quit) emits it to the old runner
   * before invalidation — and re-minted on `session_start`. Its signal is
   * both the preemption mechanism (fed to the naming fetch via prepareRename,
   * see namingSignal) and the staleness token: handlers capture it on entry
   * and the pipeline re-checks it after each step, so work from a replaced
   * session exits instead of touching a stale ctx or renaming the wrong
   * session. Abort classification lives in naming.ts.
   */
  let generationController = new AbortController();

  /**
   * Delayed initialization: capture cwd before yielding, then load config
   * without retaining the event ctx across the dynamic import boundary.
   */
  async function config(cwd: string): Promise<Config> {
    if (!cfg) {
      const { loadConfig } = await import("./config.js");
      cfg = loadConfig(cwd);
    }
    return cfg;
  }

  /**
   * Guard checks + synchronous preparation, run after config loading confirms
   * the event's generation is still current. Returns a reason when the rename is
   * skipped (disabled, done, inflight/locked, un-replaceable name, or no
   * naming context yet).
   *
   * Crucially, the naming context is built HERE - before the naming pipeline's
   * first await and after the generation check - so `ctx.sessionManager` is read
   * only while the session remains active. Session-bound values go into a plain
   * `PreparedRename` snapshot; the (possibly deferred) flow that follows never
   * touches a stale-guarded ctx getter again.
   */
  function prepareRename(
    ctx: ExtensionContext,
    options: RenameOptions | undefined,
  ): PreparedRename | RenameFailureReason {
    // cfg is read synchronously so this preparation remains before the next
    // await in every caller. config(cwd) has already populated the cache.
    const c = cfg as Config;
    if (
      !c.enabled ||
      (!options?.manual && state.done) ||
      state.inflight ||
      state.autoRenameLocked
    ) {
      // A completed initial rename (`done` or `!enabled`) is the expected
      // steady-state between re-renames — not worth logging on every input.
      // Log only the transient blocks that indicate something may be stuck.
      if (state.inflight || state.autoRenameLocked) {
        debug("renameOnce: skip (inflight or locked)", {
          enabled: c.enabled,
          done: state.done,
          inflight: state.inflight,
          autoRenameLocked: state.autoRenameLocked,
        });
      }
      if (!c.enabled) return "pi-auto-name is disabled.";
      if (state.inflight) return "A rename is already in progress.";
      if (state.autoRenameLocked) return "Renaming is locked after an external rename.";
      return "Automatic naming has already completed.";
    }

    const currentName = pi.getSessionName();
    if (!canReplace(currentName, c.replaceExistingName)) {
      debug("renameOnce: name not replaceable — latching done", {
        currentName,
        policy: c.replaceExistingName,
      });
      state.done = true;
      return 'The current name is protected by replaceExistingName: "never".';
    }

    // Build the naming context synchronously with the fresh ctx. The
    // in-progress user turn is threaded in explicitly: the `input` event
    // fires before pi appends the message, so the transcript alone has no
    // seed on the very first turn.
    let context: NamingContext | undefined;
    try {
      context = buildContext(ctx, c, options?.currentInput, () => {
        let supported = false;
        pi.events.emit("pi-codex-provider:native-audio:v1", {
          model: resolveModel(ctx.modelRegistry, ctx.model, c),
          accept: () => {
            supported = true;
          },
        });
        return supported;
      });
    } catch (error) {
      debug("renameOnce: buildContext failed", String(error));
      return "Could not read the conversation for naming.";
    }
    if (!context) {
      if (options?.currentInput && !withoutAudio(options.currentInput))
        state.awaitingAudioReply = true;
      debug("renameOnce: no naming context available");
      return "No conversation is available to name yet.";
    }

    state.inflight = true;
    state.nameAtGenerationStart = currentName;
    debug("renameOnce: starting generation", {
      currentName,
      timeoutMs: options?.timeoutMs,
    });
    return {
      generation: generationController.signal,
      state,
      c,
      currentName,
      context,
      cwd: ctx.cwd,
      sessionFile: ctx.sessionManager.getSessionFile(),
      session: {
        modelRegistry: ctx.modelRegistry,
        model: ctx.model,
        // NOTE: ctx.signal is expected to be undefined here — both callers
        // (input, agent_settled) run while the agent is idle. Preemption
        // across session replacement/reload comes from the generation
        // signal; the post-step generation checks below remain as backup.
        // See NamingSession.signal.
        signal: namingSignal(ctx.signal, generationController.signal),
      },
    };
  }

  /**
   * The rename pipeline on top of a prepared snapshot (no ctx access). Each
   * risky step is wrapped in its own small try/catch that logs exactly where it
   * failed and rethrows, so the caller of the pipeline still resets `inflight`/
   * `done` and debug pinpoints the failing stage.
   */
  async function completeRename(
    p: PreparedRename,
    options: { timeoutMs?: number } | undefined,
  ): Promise<RenameFailureReason | undefined> {
    const { c, currentName } = p;

    // Step 1: collect existing sibling session names (dedup hints). A failure
    // here is non-fatal — the prompt just loses the dedup hints. Uses the
    // captured cwd/sessionFile, not ctx.
    let titles: string[] = [];
    if (!c.skipSessionNameDedup) {
      try {
        titles = await collectExistingSessionNames(p.cwd, p.sessionFile);
      } catch (error) {
        debug(
          "renameOnce: collectExistingSessionNames failed — continuing without dedup",
          String(error),
        );
        titles = [];
      }
    }
    if (p.generation.aborted) return "Naming was aborted.";

    // Step 2: generate the names (LLM + fallback) from the prebuilt context and
    // captured session refs. generateNames returns its failures rather than
    // throwing, so a throw here would be unexpected.
    let result: GenerateNamesResult;
    try {
      result = await generateNames(p.session, c, p.context, titles, p.cwd, pi, options);
    } catch (error) {
      debug("renameOnce: generateNames threw unexpectedly", String(error));
      throw error;
    }
    if (p.generation.aborted) return "Naming was aborted.";
    debug("renameOnce: generateNames result", result);

    if (!result.ok) {
      // Aborted by session replacement/reload mid-fetch: this run belongs to
      // a dead session. Exit silently — no failure handling, no fallback
      // (which would rename the wrong session), no done-latching here beyond
      // the caller's standard reset of its own (possibly detached) state.
      if (result.reason === "aborted") {
        debug("renameOnce: naming aborted (session replaced) — exiting silently");
        return "Naming was aborted.";
      }
      await handleFailure(result.reason);
      return `Name generation failed: ${result.reason}.`;
    }

    // Step 3: apply the session name (race-guarded).
    try {
      if (p.state.autoRenameLocked || pi.getSessionName() !== p.state.nameAtGenerationStart) {
        debug("renameOnce: race guard abort — session name changed during generation", {
          nameAtGenerationStart: p.state.nameAtGenerationStart,
          current: pi.getSessionName(),
        });
        return "The session name changed during generation; no names were applied.";
      }
      debug("renameOnce: applying names", {
        previous: currentName,
        next: result.names.sessionName,
        changed: currentName !== result.names.sessionName,
        windowName: result.names.windowName,
      });
      await applySessionName(pi, p.state, c, result.names.sessionName, result.names.windowName);
    } catch (error) {
      debug("renameOnce: applySessionName failed", String(error));
      throw error;
    }
    if (p.generation.aborted) return "Naming was aborted.";

    // Step 4: sync surfaces to the generated window name.
    try {
      await syncSurfaces(pi, c, result.names.windowName, p.sessionFile);
    } catch (error) {
      debug("renameOnce: syncSurfaces failed", String(error));
      throw error;
    }
  }

  /**
   * Awaited rename: prepare synchronously with the active event ctx, then run the
   * pipeline to completion. Fired inside the event dispatch for headless flows
   * (`agent_settled` and `input`), so any error propagates to the runtime, which
   * wraps the handler await in try/catch and reports it rather than crashing.
   * Returns a skip/failure message, or undefined after a completed rename.
   */
  async function renameOnce(
    ctx: ExtensionContext,
    options?: RenameOptions,
  ): Promise<RenameFailureReason | undefined> {
    const p = prepareRename(ctx, options);
    if (typeof p === "string") return p;
    try {
      return await completeRename(p, options);
    } finally {
      p.state.inflight = false;
      p.state.done = true;
    }
  }

  /**
   * Deferred rename for interactive first-input and UI agent_settled flows:
   * same synchronous preparation (fresh ctx), but the LLM call + apply run
   * fire-and-forget so the user's turn is never blocked. The body swallows its
   * own errors: a deferred continuation can never be an unhandled rejection
   * (which would crash pi). If the session is replaced/reloaded mid-flight,
   * the rename for the replaced session is then simply skipped.
   */
  function renameOnceDeferred(ctx: ExtensionContext, options?: RenameOptions): void {
    const p = prepareRename(ctx, options);
    if (typeof p === "string") return;
    void (async () => {
      try {
        await completeRename(p, options);
      } catch (error) {
        debug("renameOnce: deferred rename aborted mid-flight", String(error));
      } finally {
        p.state.inflight = false;
        p.state.done = true;
      }
    })();
  }

  /**
   * Total-failure handling for the initial rename. Latching `done`
   * (renameOnce's finally sets it) stops the input path from retrying: the
   * session simply keeps its current name and the initial rename does not
   * land this turn. This is not a permanent lockout — a configured
   * `reRenameEveryNTurns` interval re-arms `done` on its turns, so a
   * transient failure (model down on turn one) can still recover later.
   */
  async function handleFailure(reason: GenerateFailureReason): Promise<void> {
    debug("renameOnce: name generation failed — latching done (no retry)", { reason });
  }

  pi.registerCommand("rename", {
    description: "Generate session and surface names using pi-auto-name settings",
    handler: async (args, ctx) => {
      const generation = generationController.signal;
      if (generation.aborted) return;
      if (args.trim()) {
        ctx.ui.notify(
          "Use /rename without arguments. Use /name to set a name directly.",
          "warning",
        );
        return;
      }
      await config(ctx.cwd);
      if (generation.aborted) return;
      if (!ctx.isIdle()) {
        ctx.ui.notify("Wait until the agent is idle, then run /rename again.", "warning");
        return;
      }
      try {
        const reason = await renameOnce(ctx, {
          manual: true,
          timeoutMs: ctx.hasUI ? UI_RENAME_TIMEOUT_MS : undefined,
        });
        if (generation.aborted) return;
        ctx.ui.notify(reason ?? "Session naming completed.", reason ? "warning" : "info");
      } catch (error) {
        if (generation.aborted) return;
        debug("rename: failed", String(error));
        ctx.ui.notify("Rename failed. Enable PI_AUTO_NAME_DEBUG for details.", "error");
      }
    },
  });

  pi.on("session_start", async (event, ctx) => {
    // Re-mint for the new generation, invalidating the previous one. Normally
    // already-fresh (a reloaded factory gets a new closure), but a shared
    // closure across replacement would otherwise inherit an aborted
    // controller and fail every rename.
    generationController.abort();
    generationController = new AbortController();
    const generation = generationController.signal;
    state = createState();
    cfg = undefined;
    const cwd = ctx.cwd;
    restoreProvenance(ctx, state);
    const c = await config(cwd);
    if (generation.aborted) return;
    debug("session_start", {
      reason: event.reason,
      restored: {
        lastAutoName: state.lastAutoName,
        lastAutoWindowName: state.lastAutoWindowName,
      },
    });

    // Respect an existing deliberate name; still sync surfaces to a window
    // name derived from it (stored window name, else compacted session name).
    const currentName = pi.getSessionName();
    reconcileProvenanceOnStart(state, currentName, c.respectExternalRenames);
    if (currentName && !canReplace(currentName, c.replaceExistingName)) {
      debug("session_start: existing deliberate name — initial rename skipped", { currentName });
      state.done = true;
    }
    debug("session_start: syncing surfaces", { currentName });
    logSurfacesEnv();
    // Ownership evidence for the herdr fallback: this session's transcript path.
    const sessionFile = ctx.sessionManager.getSessionFile();
    await syncSurfaces(pi, c, windowNameForSync(state, currentName), sessionFile);
  });

  pi.on("input", async (event, ctx) => {
    const generation = generationController.signal;
    if (generation.aborted) return;
    const cwd = ctx.cwd;
    const c = await config(cwd);
    if (generation.aborted) return;
    if (!c.enabled || c.initialRenameTrigger !== "first-input") {
      debug("input: ignored", {
        enabled: c.enabled,
        trigger: c.initialRenameTrigger,
      });
      return;
    }
    if (event.source === "extension") {
      debug("input: ignored (extension source)");
      return; // injected by another extension, not the user
    }
    const text = (event.text ?? "").trim();
    if (!text) {
      debug("input: ignored (empty text)");
      return;
    }
    debug("input: triggering rename", {
      hasUI: ctx.hasUI,
      text: withoutAudio(text).slice(0, 80),
    });
    // With a UI present, never block the user's turn on the naming LLM call:
    // prepare synchronously (fresh ctx) and defer only the LLM + apply with a
    // shorter naming budget so the rename lands before the agent gets far into
    // its turn. Headless (RPC/print) awaits the full budget (§4 rule 5 note;
    // Gap 5). Either way the in-progress turn is threaded in as the seed: the
    // `input` event fires before pi appends the message, so the transcript
    // alone has nothing to name on the very first turn.
    if (ctx.hasUI) {
      renameOnceDeferred(ctx, { timeoutMs: UI_RENAME_TIMEOUT_MS, currentInput: text });
      return;
    }
    await renameOnce(ctx, { currentInput: text });
  });

  /**
   * agent_settled fires once pi will not continue running automatically —
   * after auto-retries, compaction-retries, and queued follow-ups are all
   * done. That makes it the one clean boundary per *user-facing* turn: one
   * real user input = one agent_settled. Contrast agent_end (fires mid-
   * activity, while pi may still auto-compact/retry or run follow-ups) and
   * turn_end (fires once per model continuation), which is why the initial
   * rename and the turn-interval re-rename both live here.
   */
  pi.on("agent_settled", async (_event, ctx) => {
    const generation = generationController.signal;
    if (generation.aborted) return;
    const cwd = ctx.cwd;
    const c = await config(cwd);
    if (generation.aborted) return;
    if (!c.enabled) return;
    state.turnsSeen += 1;

    // Initial rename (first-agent-settled trigger): fires after the first
    // agent run has fully settled, so the naming context is stable. With a UI,
    // defer the naming request so the next user turn is not blocked; headless
    // callers keep the awaited behavior.
    if (
      (c.initialRenameTrigger === "first-agent-settled" || state.awaitingAudioReply) &&
      !state.done
    ) {
      state.awaitingAudioReply = false;
      debug("agent_settled: triggering initial rename", { hasUI: ctx.hasUI });
      if (ctx.hasUI) {
        renameOnceDeferred(ctx, { timeoutMs: UI_RENAME_TIMEOUT_MS });
      } else {
        await renameOnce(ctx, { timeoutMs: undefined });
      }
      return;
    }

    // Turn-interval re-rename. agent_settled counts real user-facing turns
    // (one input = one settled turn), so reRenameEveryNTurns behaves exactly
    // as its name implies — no per-continuation churn, and it fires at the
    // settled boundary rather than mid-turn. The first settled turn belongs
    // to the initial rename (landed at its input, or just above at its
    // settle), so intervals start counting from turn 2: without this, N=1
    // would re-rename on the very turn the initial rename landed and
    // overwrite it.
    if (
      c.reRenameEveryNTurns > 0 &&
      state.done &&
      state.turnsSeen > 1 &&
      state.turnsSeen % c.reRenameEveryNTurns === 0
    ) {
      const currentName = pi.getSessionName();
      const blocked = state.inflight || state.autoRenameLocked;
      const replaceable = canReplace(currentName, c.replaceExistingName);
      debug("agent_settled: re-rename check", {
        turnsSeen: state.turnsSeen,
        interval: c.reRenameEveryNTurns,
        currentName,
        inflight: state.inflight,
        autoRenameLocked: state.autoRenameLocked,
        canReplace: replaceable,
        renamed: !blocked && replaceable,
      });
      if (!blocked && replaceable) {
        const prevDone = state.done;
        state.done = false; // allow a re-run
        if (ctx.hasUI) {
          renameOnceDeferred(ctx, { timeoutMs: UI_RENAME_TIMEOUT_MS });
        } else {
          await renameOnce(ctx, { timeoutMs: undefined });
        }
        state.done = prevDone || state.done;
      }
    }
  });

  pi.on("session_info_changed", async (event, ctx) => {
    const generation = generationController.signal;
    if (generation.aborted) return;
    const cwd = ctx.cwd;
    const c = await config(cwd);
    if (generation.aborted) return;
    const isEcho = event.name === state.lastAutoName;
    debug("session_info_changed", {
      name: event.name,
      isEcho,
      lastAutoName: state.lastAutoName,
      respectExternalRenames: c.respectExternalRenames,
    });
    handleSessionInfoChanged(state, event.name, c.respectExternalRenames);
    // Echoes of our own rename already synced surfaces inside renameOnce;
    // only external renames (user /name, RPC, other extensions) re-sync here.
    const sessionFile = ctx.sessionManager.getSessionFile();
    if (!isEcho) await syncSurfaces(pi, c, windowNameForSync(state, event.name), sessionFile);
  });

  pi.on("session_shutdown", async () => {
    // Preempt any in-flight naming fetch from this (now dead) generation at
    // the provider boundary. The pipeline classifies the abort and exits
    // silently (see naming.ts); post-step generation checks remain as backup.
    generationController.abort();
  });
}
