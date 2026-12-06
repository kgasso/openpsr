// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type KeyboardPress, type PressTarget, scannerKey } from "../src/radios/psr500/lib/keyboard";

const press = (key: string, more: Partial<KeyboardPress> = {}): KeyboardPress => ({ key, ctrlKey: false, altKey: false, metaKey: false, defaultPrevented: false, ...more });
const page: PressTarget = { editable: false, clickable: false, dialogOpen: false };
const keyOf = (key: string, more?: Partial<KeyboardPress>, target: PressTarget = page) => scannerKey(press(key, more), target)?.key ?? null;

describe("keyboard shortcuts for the Remote tab", () => {
  it("maps the arrows, and only the arrows repeat while held", () => {
    expect(scannerKey(press("ArrowUp"), page)).toEqual({ key: "UP", repeats: true });
    expect(keyOf("ArrowDown")).toBe("DOWN");
    expect(keyOf("ArrowLeft")).toBe("LEFT");
    expect(keyOf("ArrowRight")).toBe("RIGHT");
    expect(scannerKey(press("5"), page)?.repeats).toBe(false);
    expect(scannerKey(press(" "), page)?.repeats).toBe(false);
  });

  it("maps digits, the point, Enter, the space bar and Escape", () => {
    for (const d of "0123456789") expect(keyOf(d)).toBe(d);
    expect(keyOf(".")).toBe(".");
    expect(keyOf("Enter")).toBe("ENT");
    expect(keyOf(" ")).toBe("SEL");
    expect(keyOf("Escape")).toBe("CLR");
  });

  it("leaves other keys alone", () => {
    for (const k of ["a", "Tab", "Backspace", "Delete", "!", "F1", "Shift", "+", ","]) expect(keyOf(k)).toBeNull();
  });

  it("leaves shortcuts with Ctrl, Alt or Cmd alone", () => {
    expect(keyOf("ArrowLeft", { altKey: true })).toBeNull();
    expect(keyOf("5", { ctrlKey: true })).toBeNull();
    expect(keyOf("z", { metaKey: true })).toBeNull();
  });

  it("leaves boxes to type in, open dialogs and presses already used alone", () => {
    expect(keyOf("ArrowLeft", {}, { ...page, editable: true })).toBeNull();
    expect(keyOf("5", {}, { ...page, editable: true })).toBeNull();
    expect(keyOf("Escape", {}, { ...page, dialogOpen: true })).toBeNull();
    expect(keyOf("Enter", { defaultPrevented: true })).toBeNull();
  });

  it("leaves Enter and the space bar to a focused button, but not the other keys", () => {
    const button = { ...page, clickable: true };
    expect(keyOf("Enter", {}, button)).toBeNull();
    expect(keyOf(" ", {}, button)).toBeNull();
    expect(keyOf("ArrowLeft", {}, button)).toBe("LEFT");
    expect(keyOf("7", {}, button)).toBe("7");
    expect(keyOf("Escape", {}, button)).toBe("CLR");
  });
});
