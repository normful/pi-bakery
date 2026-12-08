/**
 * Options the pickers pass through to `ctx.ui.custom()`.
 */
import type { AskBlockedStatus } from "./ask-blocked.js";

export interface AskUiOptions {
  signal?: AbortSignal;
  blocked?: AskBlockedStatus;
}
