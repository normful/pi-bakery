/**
 * Minimal structural view of a session entry that can carry an LLM response. Matches
 * the host's `ReadonlySessionManager.getEntries()` without depending on its entry
 * union, mirroring how `usage.ts` reads the same list.
 */
export interface AssistantEntryView {
  readonly type: string;
  readonly timestamp?: string | undefined;
  readonly message?: { readonly role?: string | undefined } | undefined;
}

/**
 * Timestamp of the last assistant response recorded in a session, or null when the
 * session holds none yet. A resumed session has no live clock of its own, so the
 * transcript is the only record of how long the chat has been sitting idle.
 */
export function findLastResponseAt(entries: readonly AssistantEntryView[]): number | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry || entry.type !== "message" || entry.message?.role !== "assistant") continue;
    const at = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
    if (Number.isFinite(at)) return at;
  }
  return null;
}
