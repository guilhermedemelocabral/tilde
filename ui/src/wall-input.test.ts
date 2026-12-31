import { describe, expect, test } from "vitest";
import { blockUntil, blocksPointer, canDragTab, CLICK_BLOCK_MS, DRAG_MOUSE_PX, DRAG_TOUCH_HOLD_MS, DRAG_TOUCH_SLOP_PX, dragDecision, escLeavesZoom, startsDrag, tileFromHit } from "./wall-input";

test("escLeavesZoom só fora do terminal e sem diálogo", () => {
  for (const z of [true, false]) for (const d of [true, false]) for (const i of [true, false])
    expect(escLeavesZoom(z, d, i)).toBe(z && !d && !i);
});

test("dragDecision com mouse", () => {
  expect(dragDecision("mouse", 0, 5)).toBe("wait");
  expect(dragDecision("mouse", 0, 6)).toBe("drag");
  expect(dragDecision("pen", 50, 7)).toBe("drag");
});
test("dragDecision com toque", () => {
  expect(dragDecision("touch", 100, 3)).toBe("wait");
  expect(dragDecision("touch", 200, 12)).toBe("cancel");
  expect(dragDecision("touch", 400, 0)).toBe("drag");
  expect(dragDecision("touch", 500, 30)).toBe("drag");
});
test("limites exportados batem com o plano", () => {
  expect(DRAG_MOUSE_PX).toBe(6);
  expect(DRAG_TOUCH_HOLD_MS).toBe(400);
  expect(DRAG_TOUCH_SLOP_PX).toBe(10);
});
test("startsDrag: botão principal ou toque", () => {
  expect(startsDrag(0, "mouse")).toBe(true);
  expect(startsDrag(2, "mouse")).toBe(false);
  expect(startsDrag(0, "touch")).toBe(true);
});
test("tileFromHit devolve o índice do quadro sob o ponto", () => {
  const tile = { dataset: { tile: "3" } } as unknown as HTMLElement;
  const hit = { closest: (sel: string) => (sel === "[data-tile]" ? tile : null) } as unknown as Element;
  expect(tileFromHit(hit)).toBe(3);
  const none = { closest: () => null } as unknown as Element;
  expect(tileFromHit(none)).toBeNull();
  expect(tileFromHit(null)).toBeNull();
});

test("blocksPointer: clique e duplo clique ignorados só dentro da janela após ampliar ou voltar", () => {
  const until = blockUntil(1000); // ampliou em 1000 ms
  expect(until).toBe(1000 + CLICK_BLOCK_MS);
  expect(blocksPointer("click", 1100, until)).toBe(true); // 100 ms depois: ignorado
  expect(blocksPointer("dblclick", 1100, until)).toBe(true);
  expect(blocksPointer("click", 1600, until)).toBe(false); // 600 ms depois: aceito
  expect(blocksPointer("click", 1500, until)).toBe(false); // no prazo exato: aceito
});

test("blocksPointer nunca bloqueia teclado", () => {
  const until = blockUntil(1000);
  for (const type of ["keydown", "keyup", "keypress"]) expect(blocksPointer(type, 1100, until)).toBe(false);
});

test("canDragTab bloqueia sessões tmux externas e entradas inválidas", () => {
  expect(canDragTab("w1", "s1")).toBe(true);
  expect(canDragTab("ext:vps", "main")).toBe(false);
  expect(canDragTab("ext:", "0")).toBe(false);
  expect(canDragTab(undefined, "s1")).toBe(false);
  expect(canDragTab("", "s1")).toBe(false);
  expect(canDragTab("w1", undefined)).toBe(false);
});
