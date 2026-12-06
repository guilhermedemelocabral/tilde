import { describe, expect, test } from "vitest";
import { cellAt, stepsFromDrag, wheelSeq } from "./touchscroll";

describe("touchscroll", () => {
  test("wheelSeq", () => {
    expect(wheelSeq("up", 10, 5)).toBe("\x1b[<64;10;5M");
    expect(wheelSeq("down", 1, 1)).toBe("\x1b[<65;1;1M");
  });

  test("stepsFromDrag", () => {
    expect(stepsFromDrag(-45, 15)).toBe(-3);
    expect(stepsFromDrag(7, 15)).toBe(0);
  });

  test("stepsFromDrag: sem movimento não dá -0", () => {
    expect(Object.is(stepsFromDrag(-7, 15), 0)).toBe(true);
  });

  test("stepsFromDrag: célula inválida não rola", () => {
    expect(stepsFromDrag(100, 0)).toBe(0);
  });

  test("cellAt: célula 1-based e limitada à tela", () => {
    const box = { left: 10, top: 20, width: 800, height: 400 };
    expect(cellAt(10, 20, box, 80, 20)).toEqual({ col: 1, row: 1 });
    expect(cellAt(10 + 15, 20 + 25, box, 80, 20)).toEqual({ col: 2, row: 2 });
    expect(cellAt(5000, 5000, box, 80, 20)).toEqual({ col: 80, row: 20 });
    expect(cellAt(-50, -50, box, 80, 20)).toEqual({ col: 1, row: 1 });
  });
});
