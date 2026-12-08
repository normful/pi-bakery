import {
  KeybindingsManager,
  TUI_KEYBINDINGS,
  type KeybindingsConfig,
} from "@earendil-works/pi-tui";
import { ASK_KEYBINDINGS } from "../../src/ask-keybindings.js";

/** The picker's keybindings with pi's defaults, plus optional user overrides. */
export function testKeybindings(userBindings: KeybindingsConfig = {}): KeybindingsManager {
  return new KeybindingsManager({ ...TUI_KEYBINDINGS, ...ASK_KEYBINDINGS }, userBindings);
}
