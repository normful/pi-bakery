/**
 * Keybindings for the ask picker: pi's shared selection actions plus the
 * extension's own ids, resolved against the user's keybindings.json.
 */
import {
  KeybindingsManager,
  TUI_KEYBINDINGS,
  type KeybindingDefinitions,
} from "@earendil-works/pi-tui";

declare module "@earendil-works/pi-tui" {
  interface Keybindings {
    "socrates.cancel": true;
    "socrates.clearNote": true;
    "socrates.closeNote": true;
    "socrates.note": true;
    "socrates.tab.next": true;
    "socrates.tab.previous": true;
  }
}

export const ASK_KEYBINDINGS = {
  "socrates.cancel": { defaultKeys: "ctrl+c", description: "Cancel the questions" },
  "socrates.clearNote": { defaultKeys: "shift+tab", description: "Clear the note text" },
  "socrates.closeNote": { defaultKeys: "escape", description: "Stop editing the note" },
  "socrates.note": { defaultKeys: "tab", description: "Add or edit a note on an option" },
  "socrates.tab.next": { defaultKeys: "right", description: "Next question" },
  "socrates.tab.previous": { defaultKeys: "left", description: "Previous question" },
} as const satisfies KeybindingDefinitions;

/**
 * Build the picker's keybinding manager. The manager pi injects carries the
 * user's keybindings.json, including `socrates.*` ids, but not their
 * definitions; merging the definitions in makes those ids resolvable and
 * rebindable.
 */
export function createAskKeybindings(injected?: KeybindingsManager): KeybindingsManager {
  return new KeybindingsManager(
    { ...TUI_KEYBINDINGS, ...ASK_KEYBINDINGS },
    injected?.getUserBindings() ?? {},
  );
}
