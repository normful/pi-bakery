/**
 * Footer hints that show the keys a user actually has configured.
 */
import type { Keybinding, KeybindingsManager } from "@earendil-works/pi-tui";

function formatKeyPart(part: string): string {
  return process.platform === "darwin" && part.toLowerCase() === "alt" ? "option" : part;
}

/** Configured keys for one action, joined with `/`, for example `ctrl+c`. */
export function keyTextOf(keybindings: KeybindingsManager, keybinding: Keybinding): string {
  const keys = keybindings.getKeys(keybinding);
  return keys.map((key) => key.split("+").map(formatKeyPart).join("+")).join("/");
}

/** Two actions shown as one hint, for example `up/down move`. */
export function keyPairHint(
  keybindings: KeybindingsManager,
  first: Keybinding,
  second: Keybinding,
  description: string,
): string {
  // A user can unbind both ids with `[]`; the hint then names only the action.
  const firstKeys = keyTextOf(keybindings, first);
  const secondKeys = keyTextOf(keybindings, second);
  const keys = [firstKeys, secondKeys].filter((key) => key.length > 0).join("/");
  return keys ? `${keys} ${description}` : description;
}

/** One action and its description, for example `enter submit`. */
export function keyActionHint(
  keybindings: KeybindingsManager,
  keybinding: Keybinding,
  description: string,
): string {
  const keys = keyTextOf(keybindings, keybinding);
  return keys ? `${keys} ${description}` : description;
}
