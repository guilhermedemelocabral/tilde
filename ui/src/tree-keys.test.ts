import { describe, expect, test } from "vitest";
import { nextIndex, type TreeRow } from "./tree-keys";

const folder = (level: number, expanded: boolean): TreeRow => ({ level, expandable: true, expanded });
const leaf = (level: number): TreeRow => ({ level, expandable: false, expanded: false });

// 0 vps (aberta)
// 1   api-loja (aberto)
// 2     tarefa a
// 3     tarefa b
// 4   lista (fechado)
// 5 ryzen (fechada)
// 6 solta (folha, nível 1)
const rows: TreeRow[] = [folder(1, true), folder(2, true), leaf(3), leaf(3), folder(2, false), folder(1, false), leaf(1)];

describe("nextIndex: setas, Home e End", () => {
  test("↓ anda uma linha e para na última", () => {
    expect(nextIndex("ArrowDown", 0, rows)).toEqual({ index: 1 });
    expect(nextIndex("ArrowDown", 5, rows)).toEqual({ index: 6 });
    expect(nextIndex("ArrowDown", 6, rows)).toEqual({ index: 6 });
  });

  test("↑ anda uma linha e para na primeira", () => {
    expect(nextIndex("ArrowUp", 3, rows)).toEqual({ index: 2 });
    expect(nextIndex("ArrowUp", 1, rows)).toEqual({ index: 0 });
    expect(nextIndex("ArrowUp", 0, rows)).toEqual({ index: 0 });
  });

  test("Home vai para a primeira linha e End para a última", () => {
    expect(nextIndex("Home", 4, rows)).toEqual({ index: 0 });
    expect(nextIndex("End", 2, rows)).toEqual({ index: 6 });
    expect(nextIndex("Home", 0, rows)).toEqual({ index: 0 });
    expect(nextIndex("End", 6, rows)).toEqual({ index: 6 });
  });

  test("uma linha só: tudo fica nela", () => {
    const one = [leaf(1)];
    expect(nextIndex("ArrowDown", 0, one)).toEqual({ index: 0 });
    expect(nextIndex("ArrowUp", 0, one)).toEqual({ index: 0 });
    expect(nextIndex("Home", 0, one)).toEqual({ index: 0 });
    expect(nextIndex("End", 0, one)).toEqual({ index: 0 });
  });
});

describe("nextIndex: → abre ou entra", () => {
  test("→ numa linha fechada pede para abrir e não sai dela", () => {
    expect(nextIndex("ArrowRight", 4, rows)).toEqual({ index: 4, toggle: "open" });
    expect(nextIndex("ArrowRight", 5, rows)).toEqual({ index: 5, toggle: "open" });
  });

  test("→ numa linha aberta vai para o primeiro filho", () => {
    expect(nextIndex("ArrowRight", 0, rows)).toEqual({ index: 1 });
    expect(nextIndex("ArrowRight", 1, rows)).toEqual({ index: 2 });
  });

  test("→ numa linha aberta sem filhos (projeto vazio) fica onde está", () => {
    const empty = [folder(1, true), folder(1, false)];
    expect(nextIndex("ArrowRight", 0, empty)).toEqual({ index: 0 });
    // O que vem depois só é filho se o nível for maior.
    expect(nextIndex("ArrowRight", 1, empty)).toEqual({ index: 1, toggle: "open" });
  });

  test("→ numa folha não faz nada", () => {
    expect(nextIndex("ArrowRight", 2, rows)).toEqual({ index: 2 });
    expect(nextIndex("ArrowRight", 6, rows)).toEqual({ index: 6 });
  });
});

describe("nextIndex: ← fecha ou sobe", () => {
  test("← numa linha aberta pede para fechar e não sai dela", () => {
    expect(nextIndex("ArrowLeft", 0, rows)).toEqual({ index: 0, toggle: "close" });
    expect(nextIndex("ArrowLeft", 1, rows)).toEqual({ index: 1, toggle: "close" });
  });

  test("← numa linha fechada vai para o pai (o primeiro nível menor acima)", () => {
    // "lista" (nível 2) sobe para "vps" (nível 1), não para o irmão "api-loja" (nível 2).
    expect(nextIndex("ArrowLeft", 4, rows)).toEqual({ index: 0 });
  });

  test("← numa folha vai para o pai", () => {
    expect(nextIndex("ArrowLeft", 3, rows)).toEqual({ index: 1 });
    expect(nextIndex("ArrowLeft", 2, rows)).toEqual({ index: 1 });
  });

  test("← pula irmãos e netos até achar um nível menor", () => {
    // A linha 5 (nível 1, fechada) não tem pai.
    expect(nextIndex("ArrowLeft", 5, rows)).toEqual({ index: 5 });
    // Nível 3 depois de um nível 2 fechado e de um nível 1: o pai é o nível 2 mais perto.
    const deep = [folder(1, true), folder(2, true), leaf(3), leaf(2), leaf(3)];
    expect(nextIndex("ArrowLeft", 4, deep)).toEqual({ index: 3 });
    expect(nextIndex("ArrowLeft", 2, deep)).toEqual({ index: 1 });
  });

  test("← sem pai (nível 1, folha ou fechada) fica onde está", () => {
    expect(nextIndex("ArrowLeft", 6, rows)).toEqual({ index: 6 });
  });
});

describe("nextIndex: listas planas e casos de borda", () => {
  const flat = [leaf(1), leaf(1), leaf(1)];

  test("em lista plana, → e ← não mexem", () => {
    expect(nextIndex("ArrowRight", 1, flat)).toEqual({ index: 1 });
    expect(nextIndex("ArrowLeft", 1, flat)).toEqual({ index: 1 });
    expect(nextIndex("ArrowDown", 1, flat)).toEqual({ index: 2 });
  });

  test("tecla desconhecida dá null", () => {
    for (const k of ["a", "Enter", " ", "Tab", "Escape", "PageDown", "F10", "ContextMenu", ""]) {
      expect(nextIndex(k, 1, rows)).toBeNull();
    }
  });

  test("sem linhas, nada se move", () => {
    expect(nextIndex("ArrowDown", 0, [])).toBeNull();
    expect(nextIndex("Home", -1, [])).toBeNull();
  });

  test("linha atual fora da lista: setas voltam para a primeira; Home e End continuam valendo", () => {
    for (const k of ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"]) {
      expect(nextIndex(k, -1, rows)).toEqual({ index: 0 });
      expect(nextIndex(k, 99, rows)).toEqual({ index: 0 });
    }
    expect(nextIndex("Home", -1, rows)).toEqual({ index: 0 });
    expect(nextIndex("End", 99, rows)).toEqual({ index: 6 });
  });
});
