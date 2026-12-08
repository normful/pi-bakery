import {
  KeybindingsManager,
  TUI_KEYBINDINGS,
  type KeybindingsConfig,
} from "@earendil-works/pi-tui";

/**
 * What pi injects into `ctx.ui.custom()`: the shared TUI bindings plus the
 * user's overrides. It knows no `socrates.*` definitions; the picker has to
 * add those itself, and every UI test then exercises that merge.
 */
export function testKeybindings(userBindings: KeybindingsConfig = {}): KeybindingsManager {
  return new KeybindingsManager(TUI_KEYBINDINGS, userBindings);
}
