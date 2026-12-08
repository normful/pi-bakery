import { describe, expect, it } from "vitest";
import { createAskKeybindings } from "../src/ask-keybindings.js";
import { keyActionHint, keyPairHint, keyTextOf } from "../src/ask-key-hints.js";
import { testKeybindings } from "./support/keybindings.js";

describe("footer key hints", () => {
  it("shows the configured keys for one action", () => {
    const keybindings = createAskKeybindings(testKeybindings());

    expect(keyTextOf(keybindings, "socrates.cancel")).toBe("ctrl+c");
    expect(keyActionHint(keybindings, "tui.select.confirm", "submit")).toBe("enter submit");
  });

  it("joins a pair with a slash", () => {
    const keybindings = createAskKeybindings(testKeybindings());

    expect(
      keyPairHint(keybindings, "socrates.tab.previous", "socrates.tab.next", "switch tabs"),
    ).toBe("left/right switch tabs");
  });

  it("drops an unbound side instead of leaving a dangling slash", () => {
    const keybindings = createAskKeybindings(
      testKeybindings({ "tui.select.up": [], "tui.select.down": [] }),
    );

    expect(keyPairHint(keybindings, "tui.select.up", "tui.select.down", "move")).toBe("move");
    expect(keyTextOf(keybindings, "tui.select.up")).toBe("");
  });

  it("keeps the bound side of a half-bound pair", () => {
    const keybindings = createAskKeybindings(testKeybindings({ "tui.select.up": [] }));

    expect(keyPairHint(keybindings, "tui.select.up", "tui.select.down", "move")).toBe("down move");
    expect(keyActionHint(keybindings, "tui.select.up", "move")).toBe("move");
  });
});
