import { describe, expect, it } from "vitest";
import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { createAskKeybindings } from "../src/ask-keybindings.js";
import { testKeybindings } from "./support/keybindings.js";

describe("ask keybindings", () => {
  it("defines the socrates ids that pi's own table lacks", () => {
    const piOnly = new KeybindingsManager(TUI_KEYBINDINGS, { "socrates.cancel": "x" });
    expect(piOnly.matches("x", "socrates.cancel")).toBe(false);

    const merged = createAskKeybindings(piOnly);
    expect(merged.matches("x", "socrates.cancel")).toBe(true);
  });

  it("binds pi's selection actions and the picker's own actions", () => {
    const keybindings = createAskKeybindings(testKeybindings());

    expect(keybindings.matches("\u001b[B", "tui.select.down")).toBe(true);
    expect(keybindings.matches("\r", "tui.select.confirm")).toBe(true);
    expect(keybindings.matches("\t", "socrates.note")).toBe(true);
    expect(keybindings.matches("\u001b[Z", "socrates.clearNote")).toBe(true);
    expect(keybindings.matches("\u001b", "socrates.closeNote")).toBe(true);
    expect(keybindings.matches("\u0003", "socrates.cancel")).toBe(true);
    expect(keybindings.matches("\u001b[D", "socrates.tab.previous")).toBe(true);
    expect(keybindings.matches("\u001b[C", "socrates.tab.next")).toBe(true);
  });

  it("applies user overrides for socrates ids", () => {
    const keybindings = createAskKeybindings(testKeybindings({ "socrates.cancel": "x" }));

    expect(keybindings.matches("x", "socrates.cancel")).toBe(true);
    expect(keybindings.matches("\u0003", "socrates.cancel")).toBe(false);
  });

  it("honours overrides for shared pi ids and ignores undefined ones", () => {
    const keybindings = createAskKeybindings(
      testKeybindings({ "tui.select.up": "k", "app.tools.expand": "ctrl+o" }),
    );

    expect(keybindings.matches("k", "tui.select.up")).toBe(true);
    expect(keybindings.getKeys("app.tools.expand" as never)).toEqual([]);
  });
});
