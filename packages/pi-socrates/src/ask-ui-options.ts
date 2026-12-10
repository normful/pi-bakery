/**
 * Options the pickers take: what `ctx.ui.custom()` receives, plus the text the
 * explain row sends back.
 */
import type { AskBlockedStatus } from "./ask-blocked.js";

export interface AskUiOptions {
  signal?: AbortSignal;
  blocked?: AskBlockedStatus;
  /** Answer text for the explain row; the config default applies when omitted. */
  explainPrompt?: string;
}
