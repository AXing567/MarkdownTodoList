import { describe, expect, it } from "vitest";
import { calculateTodoMetaOffset } from "./todoMetaVisibility";

describe("calculateTodoMetaOffset", () => {
  it("keeps metadata in its natural position when it is already visible", () => {
    expect(
      calculateTodoMetaOffset({
        naturalTop: 120,
        naturalBottom: 140,
        visibleTop: 100,
        visibleBottom: 200
      })
    ).toBe(0);
  });

  it("moves metadata above the bottom edge without changing scroll position", () => {
    expect(
      calculateTodoMetaOffset({
        naturalTop: 240,
        naturalBottom: 260,
        visibleTop: 100,
        visibleBottom: 200
      })
    ).toBe(-60);
  });

  it("moves metadata below the top edge when the row is leaving upward", () => {
    expect(
      calculateTodoMetaOffset({
        naturalTop: 80,
        naturalBottom: 100,
        visibleTop: 110,
        visibleBottom: 200
      })
    ).toBe(30);
  });

  it("keeps the metadata bottom visible when both edges cannot fit", () => {
    expect(
      calculateTodoMetaOffset({
        naturalTop: 80,
        naturalBottom: 160,
        visibleTop: 100,
        visibleBottom: 140
      })
    ).toBe(-20);
  });
});
