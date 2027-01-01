import { describe, expect, test } from "vitest";
import {
  WALL_LIVE_MAX,
  clampKanbanTarget,
  compactSlots,
  dropOnTile,
  firstFreeTile,
  kanbanReorderIndices,
  liveMask,
  moveSlot,
  nextTile,
  onWallKeys,
  placeNew,
  putChoices,
  pruneSlots,
  sameSlots,
  slotKey,
  trimSlots,
} from "./wall-slots";

const A = { wsId: "w1", sid: "a" },
  B = { wsId: "w1", sid: "b" },
  C = { wsId: "w2", sid: "c" };

describe("wall-slots", () => {
  test("slotKey", () => {
    expect(slotKey(A)).toBe("w1/a");
  });

  test("dropOnTile", () => {
    expect(dropOnTile([], 2, A)).toEqual([null, null, A]);
    expect(dropOnTile([A, B], 1, A)).toEqual([B, A]); // troca
    expect(dropOnTile([A, null], 1, A)).toEqual([null, A]); // move
    expect(dropOnTile([A, B], 0, C)).toEqual([C, B]); // substitui
    expect(dropOnTile([A, B], 0, A)).toEqual([A, B]);
    const s = [A];
    expect(dropOnTile(s, 64, B)).toBe(s);
    expect(dropOnTile(s, -1, B)).toBe(s);
    dropOnTile(s, 0, B);
    expect(s).toEqual([A]); // entrada intacta
  });

  test("trimSlots", () => {
    expect(trimSlots([A, null, null])).toEqual([A]);
    expect(trimSlots([null])).toEqual([]);
  });

  test("pruneSlots", () => {
    const views = [
      { workspace: { id: "w1" }, sessions: [{ id: "a", workspaceId: "w1" }], error: "" },
      { workspace: { id: "w2" }, sessions: [], error: "sem conexão" },
    ];
    expect(pruneSlots([A, B, C, { wsId: "w3", sid: "z" }], views)).toEqual([A, null, C, null]);
    const s = [A, B];
    expect(pruneSlots(s, [])).toBe(s);
  });

  test("onWallKeys só conta os quadros visíveis", () => {
    expect(onWallKeys([A, B, C], 2)).toEqual(new Set(["w1/a", "w1/b"]));
  });

  test("liveMask para em 16 ocupados", () => {
    expect(WALL_LIVE_MAX).toBe(16);
    expect(liveMask([A, null, B, C], 4, 2)).toEqual([true, false, true, false]);
    const full = Array.from({ length: 25 }, (_, i) => ({ wsId: "w", sid: String(i) }));
    const m = liveMask(full, 25);
    expect(m.filter(Boolean).length).toBe(16);
    expect(m[15]).toBe(true);
    expect(m[16]).toBe(false);
    expect(liveMask([A], 4)).toEqual([true, false, false, false]);
  });

  test("sameSlots", () => {
    expect(sameSlots([A, null], [{ ...A }, null])).toBe(true);
    expect(sameSlots([A], [A, null])).toBe(false);
  });
});

// Ajustar (af e bf): a grade sai de quantas tarefas há, então elas ficam em sequência. Um null no meio
// empurraria a última tarefa para fora da grade ([A, null, C] daria 2 quadros e C no terceiro).
describe("compactSlots", () => {
  test("tira os buracos e mantém a ordem", () => {
    expect(compactSlots([A, null, C])).toEqual([A, C]);
    expect(compactSlots([null, B, null, null, C, null])).toEqual([B, C]);
  });

  test("sem buraco, a mesma sequência; vazio continua vazio", () => {
    expect(compactSlots([A, B, C])).toEqual([A, B, C]);
    expect(compactSlots([null, null])).toEqual([]);
    expect(compactSlots([])).toEqual([]);
  });

  test("não muda a entrada", () => {
    const s = [A, null, C];
    compactSlots(s);
    expect(s).toEqual([A, null, C]);
  });
});

// Tarefa nova: ocupa o primeiro quadro livre do Mural (o botão "Pôr no Mural…" e a criação pela tela).
describe("firstFreeTile", () => {
  test("o primeiro quadro vazio, no meio ou depois do último", () => {
    expect(firstFreeTile([], 4)).toBe(0);
    expect(firstFreeTile([A, null, C], 4)).toBe(1);
    expect(firstFreeTile([A, B], 4)).toBe(2);
    expect(firstFreeTile([null, B], 4)).toBe(0);
  });

  test("cheio, ou sem quadros: -1", () => {
    expect(firstFreeTile([A, B, C], 3)).toBe(-1);
    expect(firstFreeTile([A], 0)).toBe(-1);
    expect(firstFreeTile([A, B], 1)).toBe(-1); // só os tileCount primeiros contam
  });

  test("quadro vazio além dos visíveis não vale", () => {
    expect(firstFreeTile([A, B, null], 2)).toBe(-1);
  });

  test("valor de tileCount fora do normal não quebra", () => {
    expect(firstFreeTile([A], Number.NaN)).toBe(-1);
    expect(firstFreeTile([A], -3)).toBe(-1);
    expect(firstFreeTile([], 1000)).toBe(0);
    const full = Array.from({ length: 64 }, (_, i) => ({ wsId: "w", sid: String(i) }));
    expect(firstFreeTile(full, 1000)).toBe(-1); // o teto de posições guardadas é 64
  });

  test("não muda a entrada", () => {
    const s = [A, null];
    firstFreeTile(s, 3);
    expect(s).toEqual([A, null]);
  });
});

describe("nextTile", () => {
  test("layout fixo: o primeiro livre dentro dos quadros", () => {
    expect(nextTile([A, null, C], 4, false)).toBe(1);
    expect(nextTile([A, B, C], 3, false)).toBe(-1);
  });

  test("Ajustar: sempre o seguinte ao último, a grade cresce", () => {
    expect(nextTile([A, B], 2, true)).toBe(2); // sem quadro sobrando, e ainda assim cabe
    expect(nextTile([], 0, true)).toBe(0);
  });

  test("Ajustar com buraco antigo conta só as tarefas", () => {
    expect(nextTile([A, null, C], 3, true)).toBe(2);
  });

  test("Ajustar cheio no teto de 64", () => {
    const full = Array.from({ length: 64 }, (_, i) => ({ wsId: "w", sid: String(i) }));
    expect(nextTile(full, 64, true)).toBe(-1);
  });
});

describe("placeNew", () => {
  test("layout fixo: entra no primeiro quadro livre", () => {
    expect(placeNew([A, null, C], 4, false, B)).toEqual([A, B, C]);
    expect(placeNew([], 4, false, A)).toEqual([A]);
  });

  test("layout fixo cheio: null e nada muda", () => {
    expect(placeNew([A, B], 2, false, C)).toBeNull();
  });

  test("Ajustar: entra no fim, sem buraco", () => {
    expect(placeNew([A, B], 2, true, C)).toEqual([A, B, C]);
    expect(placeNew([A, null, C], 3, true, B)).toEqual([A, C, B]);
  });

  // wall.ts não compacta de novo depois de placeNew: o que sai daqui já é a sequência final.
  test("Ajustar: o resultado já está compacto (quem chama não precisa compactar de novo)", () => {
    for (const s of [[A, null, C], [null, null, A], [A, null, null, C, null]]) {
      const out = placeNew(s, 5, true, B);
      expect(out).not.toBeNull();
      expect(out).toEqual(compactSlots(out ?? []));
    }
  });

  test("quem já está no Mural não entra de novo", () => {
    expect(placeNew([A, B], 4, false, { ...A })).toBeNull();
    expect(placeNew([A, B], 4, true, { ...B })).toBeNull();
  });

  test("não muda a entrada", () => {
    const s = [A, null];
    placeNew(s, 3, false, B);
    placeNew(s, 3, true, B);
    expect(s).toEqual([A, null]);
  });
});

// "Pôr no Mural…": o primeiro livre vem em cima e cada quadro depois. O livre não se repete na lista.
describe("putChoices", () => {
  const T = (title: string, machine = "vps") => ({ title, machine });

  test("grade fixa: o primeiro livre em cima e os outros quadros, sem repetir o livre", () => {
    const out = putChoices({ fit: false, free: 1, tiles: [T("A"), null, T("C", ""), null] });
    expect(out).toEqual([
      { label: "Primeiro quadro livre", sub: "Quadro 2", tile: 1 },
      { label: "Quadro 1", sub: "no lugar de A · vps", tile: 0 },
      { label: "Quadro 3", sub: "no lugar de C", tile: 2 },
      { label: "Quadro 4", sub: "vazio", tile: 3 },
    ]);
    expect(out.filter((c) => c.tile === 1)).toHaveLength(1);
  });

  test("grade fixa cheia: sem atalho, só os quadros ocupados (trocar um por esta)", () => {
    const out = putChoices({ fit: false, free: -1, tiles: [T("A"), T("B")] });
    expect(out.map((c) => [c.label, c.tile])).toEqual([["Quadro 1", 0], ["Quadro 2", 1]]);
  });

  test("Ajustar: No fim e os quadros ocupados; o vazio é só a sobra da grade e não entra", () => {
    const out = putChoices({ fit: true, free: 2, tiles: [T("A"), T("B"), null, null] });
    expect(out).toEqual([
      { label: "No fim", sub: "Quadro 3", tile: 2 },
      { label: "Quadro 1", sub: "no lugar de A · vps", tile: 0 },
      { label: "Quadro 2", sub: "no lugar de B · vps", tile: 1 },
    ]);
  });

  test("Mural sem quadro nesta tela: lista vazia", () => {
    expect(putChoices({ fit: false, free: -1, tiles: [] })).toEqual([]);
  });
});

describe("kanban (clampKanbanTarget, kanbanReorderIndices, moveSlot)", () => {
  test("clampKanbanTarget limita ao último ocupado em Ajustar e ao fim da grade em fixo", () => {
    expect(clampKanbanTarget([true, true, true, false], 0, 3, true)).toBe(2);
    expect(clampKanbanTarget([true, true, true, false], 0, 3, false)).toBe(3);
    expect(clampKanbanTarget([true, true, false], 0, -5, true)).toBe(0);
    expect(clampKanbanTarget([], 0, 2, true)).toBe(0);
  });

  test("kanbanReorderIndices desloca vizinhos ao inserir e troca direto em vazio fixo", () => {
    expect(kanbanReorderIndices([true, true, true, false], 0, 2, true)).toEqual([1, 2, 0, 3]);
    expect(kanbanReorderIndices([true, true, true, false], 2, 0, true)).toEqual([2, 0, 1, 3]);
    expect(kanbanReorderIndices([true, true, true, false], 0, 3, true)).toEqual([1, 2, 0, 3]);
    expect(kanbanReorderIndices([true, false, true, false], 0, 3, false)).toEqual([3, 1, 2, 0]);
    expect(kanbanReorderIndices([true, true, true, false], 1, 1, true)).toEqual([0, 1, 2, 3]);
  });

  test("moveSlot desloca estilo Kanban, é idempotente e não muta entrada", () => {
    const src = [A, B, C];
    expect(moveSlot(src, 2, A, true)).toEqual([B, C, A]);
    expect(moveSlot(src, 0, C, true)).toEqual([C, A, B]);
    expect(src).toEqual([A, B, C]);

    const after = moveSlot(src, 2, A, true);
    expect(moveSlot(after, 2, A, true)).toBe(after);

    const fixed = [A, null, B, null];
    expect(moveSlot(fixed, 3, A, false)).toEqual([null, null, B, A]);
    expect(moveSlot(fixed, 2, A, false)).toEqual([null, B, A, null]);
  });
});
