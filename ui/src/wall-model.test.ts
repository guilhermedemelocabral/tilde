import { describe, expect, test } from "vitest";
import type { WallLayout, WallRect } from "./api";
import {
  CUSTOM_MIN_SIDE,
  FALLBACK_LAYOUT,
  FIT_FEATURE_ID,
  FIT_ID,
  MAX_SIDE,
  autoBar,
  autoId,
  autoLayout,
  canFeature,
  cellFromPoint,
  fitByDefault,
  clearMerges,
  dragPreview,
  densityText,
  EMPTY_TILE_MSG,
  featureOffReason,
  fitButtonText,
  GONE_TILE_MSG,
  gridArea,
  intersects,
  contains,
  layoutError,
  mergeAt,
  mergeRect,
  rectFrom,
  resizeBase,
  resolveLayout,
  splitMerge,
  tileCount,
  tilesOf,
} from "./wall-model";

const L = (cols: number, rows: number, merges: WallRect[] = []): WallLayout => ({ id: "x", name: "x", cols, rows, merges });
const R = (r: number, c: number, h: number, w: number): WallRect => ({ r, c, h, w });
const P6 = { ...L(3, 3, [R(0, 0, 2, 2)]), id: "p6" };
const P8 = { ...L(4, 4, [R(0, 0, 3, 3)]), id: "p8" };
const P13 = { ...L(4, 4, [R(1, 1, 2, 2)]), id: "p13" };
const P4 = { ...L(2, 2), id: "p4" };
const A = (rows: number): WallLayout => ({ id: `a${rows}`, name: `${rows} linhas`, cols: rows, rows, merges: [], auto: true });
const D = (rows: number): WallLayout => ({ id: `d${rows}`, name: `${rows} linhas com destaque`, cols: Math.max(3, rows), rows, merges: [R(0, 0, 2, 2)], auto: true });
const AUTOS = [A(1), A(2), A(3), A(4), D(2), D(3), D(4)];

describe("wall-model", () => {
  test("constantes do modelo", () => {
    expect(MAX_SIDE).toBe(8);
    expect(CUSTOM_MIN_SIDE).toBe(2);
    expect(FALLBACK_LAYOUT).toEqual({ id: "a2", name: "2 linhas", cols: 2, rows: 2, merges: [], auto: true });
  });

  test("tilesOf em ordem de leitura", () => {
    expect(tilesOf(P6)).toEqual([R(0,0,2,2), R(0,2,1,1), R(1,2,1,1), R(2,0,1,1), R(2,1,1,1), R(2,2,1,1)]);
    expect(tilesOf(P13)[5]).toEqual(R(1,1,2,2));
    expect(tilesOf(P8).slice(0, 4)).toEqual([R(0,0,3,3), R(0,3,1,1), R(1,3,1,1), R(2,3,1,1)]);
  });

  test("tileCount dos presets", () => {
    expect([L(1,1), P4, P6, P8, L(3,3), P13, L(4,4), L(3,2), L(4,3), L(5,5)].map(tileCount))
      .toEqual([1, 4, 6, 8, 9, 13, 16, 6, 12, 25]);
  });

  test("layoutError com as mensagens do motor", () => {
    expect(layoutError(P6)).toBeNull();
    expect(layoutError(L(8, 8))).toBeNull();
    expect(layoutError(L(0, 2))).toBe("grade inválida: 0×2 (de 1×1 até 8×8)");
    expect(layoutError(L(9, 2))).toBe("grade inválida: 9×2 (de 1×1 até 8×8)");
    expect(layoutError(L(3, 3, [R(0,0,1,1)]))).toBe("junção 1 precisa de pelo menos 2 quadradinhos");
    expect(layoutError(L(3, 3, [R(2,2,2,2)]))).toBe("junção 1 sai da grade");
    expect(layoutError(L(4, 4, [R(0,0,2,2), R(1,1,2,2)]))).toBe("junções 1 e 2 se sobrepõem");
    expect(layoutError(L(4, 4, [R(0,0,2,2), R(0,2,2,2)]))).toBeNull();
  });

  test("mensagens são as do motor (wall_test.go), em NFC e com × U+00D7", () => {
    // Literais copiados de motor/internal/store/wall_test.go.
    const goCols0 = "grade inválida: 0×2 (de 1×1 até 8×8)";
    const goJuncao1x1 = "junção 1 precisa de pelo menos 2 quadradinhos";
    const goFora = "junção 1 sai da grade";
    const goSobre = "junções 1 e 2 se sobrepõem";
    expect(layoutError(L(0, 2))).toBe(goCols0);
    expect(layoutError(L(3, 3, [R(0,0,1,1)]))).toBe(goJuncao1x1);
    expect(layoutError(L(3, 3, [R(2,2,2,2)]))).toBe(goFora);
    expect(layoutError(L(4, 4, [R(0,0,2,2), R(1,1,2,2)]))).toBe(goSobre);
    const msg = layoutError(L(0, 2)) as string;
    expect(msg.normalize("NFC")).toBe(msg);
    expect(msg.includes("×")).toBe(true);
  });

  test("tamanhos que estourariam numa conta ingênua são sai da grade", () => {
    // Go: H e W de 2^32 e R de MaxInt. Aqui: sem h*w nem r+h.
    expect(layoutError(L(3, 3, [R(0, 0, 2 ** 32, 2 ** 32)]))).toBe("junção 1 sai da grade");
    expect(layoutError(L(3, 3, [R(Number.MAX_SAFE_INTEGER, 0, 1, 2)]))).toBe("junção 1 sai da grade");
    expect(layoutError(L(3, 3, [R(0, 0, Number.MAX_SAFE_INTEGER, 1)]))).toBe("junção 1 sai da grade");
    expect(layoutError(L(3, 3, [R(0, 0, 0, 2)]))).toBe("junção 1 precisa de pelo menos 2 quadradinhos");
    expect(layoutError(L(3, 3, [R(0, 0, -1, 2)]))).toBe("junção 1 precisa de pelo menos 2 quadradinhos");
  });

  test("números não inteiros e não finitos são rejeitados (não há mensagem do motor para eles)", () => {
    // JSON não tem NaN nem Infinity: JSON.stringify manda null, e o Go lê null como 0.
    // O motor rejeita 1.5 antes da validação (400 corpo JSON inválido). Aqui vale a regra do campo.
    expect(layoutError(L(Number.NaN, 2))).toBe("grade inválida: NaN×2 (de 1×1 até 8×8)");
    expect(layoutError(L(2, 1.5))).toBe("grade inválida: 2×1.5 (de 1×1 até 8×8)");
    expect(layoutError(L(3, 3, [R(0, 0, 1.5, 2)]))).toBe("junção 1 precisa de pelo menos 2 quadradinhos");
    expect(layoutError(L(3, 3, [R(0, 0, 2, Number.POSITIVE_INFINITY)]))).toBe("junção 1 precisa de pelo menos 2 quadradinhos");
    expect(layoutError(L(3, 3, [R(Number.NaN, 0, 2, 2)]))).toBe("junção 1 sai da grade");
  });

  test("mergeRect junta, absorve e recusa", () => {
    expect(mergeRect(L(4,4), { r: 1, c: 2 }, { r: 2, c: 3 })?.merges).toEqual([R(1,2,2,2)]);
    expect(mergeRect(L(4,4), { r: 2, c: 3 }, { r: 1, c: 2 })?.merges).toEqual([R(1,2,2,2)]);
    expect(mergeRect(L(4,4), { r: 1, c: 1 }, { r: 1, c: 1 })).toBeNull();
    const one = L(4, 4, [R(0,0,2,2)]);
    expect(mergeRect(one, { r: 0, c: 0 }, { r: 2, c: 2 })?.merges).toEqual([R(0,0,3,3)]);
    expect(mergeRect(one, { r: 1, c: 1 }, { r: 2, c: 2 })).toBeNull();
    const two = mergeRect(one, { r: 2, c: 0 }, { r: 3, c: 1 });
    expect(two?.merges).toEqual([R(0,0,2,2), R(2,0,2,2)]);
    expect(tileCount(two as WallLayout)).toBe(10);
    expect(one.merges).toEqual([R(0,0,2,2)]); // entrada intacta
  });

  test("mergeRect recusa retângulo fora da grade", () => {
    expect(mergeRect(L(4, 4), { r: 3, c: 3 }, { r: 4, c: 4 })).toBeNull();
    expect(mergeRect(L(4, 4), { r: -1, c: 0 }, { r: 0, c: 1 })).toBeNull();
  });

  test("splitMerge, clearMerges, resizeBase, mergeAt", () => {
    const two = L(4, 4, [R(0,0,2,2), R(2,2,2,2)]);
    expect(splitMerge(two, 0).merges).toEqual([R(2,2,2,2)]);
    expect(splitMerge(two, 5)).toBe(two);
    expect(clearMerges(two).merges).toEqual([]);
    expect(resizeBase(two, 3, 3).merges).toEqual([R(0,0,2,2)]);
    expect(resizeBase(two, 1, 12)).toMatchObject({ cols: 2, rows: 8 });
    expect(mergeAt(two, { r: 3, c: 3 })).toBe(1);
    expect(mergeAt(two, { r: 0, c: 3 })).toBe(-1);
  });

  test("contains é inclusivo e intersects é estrito", () => {
    expect(contains(R(0, 0, 2, 2), R(0, 0, 2, 2))).toBe(true);
    expect(contains(R(0, 0, 2, 2), R(1, 1, 1, 1))).toBe(true);
    expect(contains(R(0, 0, 2, 2), R(1, 1, 2, 2))).toBe(false);
    expect(intersects(R(0, 0, 2, 2), R(0, 2, 2, 2))).toBe(false); // encostada
    expect(intersects(R(0, 0, 2, 2), R(1, 1, 2, 2))).toBe(true);
  });

  test("rectFrom cobre as duas células em qualquer ordem", () => {
    expect(rectFrom({ r: 2, c: 3 }, { r: 1, c: 2 })).toEqual(R(1, 2, 2, 2));
    expect(rectFrom({ r: 1, c: 1 }, { r: 1, c: 1 })).toEqual(R(1, 1, 1, 1));
  });

  test("cellFromPoint limita à grade", () => {
    const box = { left: 0, top: 0, width: 400, height: 200 };
    expect(cellFromPoint(50, 50, box, 4, 2)).toEqual({ r: 0, c: 0 });
    expect(cellFromPoint(399, 199, box, 4, 2)).toEqual({ r: 1, c: 3 });
    expect(cellFromPoint(-10, 500, box, 4, 2)).toEqual({ r: 1, c: 0 });
    expect(cellFromPoint(400, 0, box, 4, 2)).toEqual({ r: 0, c: 3 });
  });

  test("cellFromPoint com caixa vazia devolve a célula 0,0", () => {
    expect(cellFromPoint(10, 10, { left: 0, top: 0, width: 0, height: 200 }, 4, 2)).toEqual({ r: 0, c: 0 });
    expect(cellFromPoint(10, 10, { left: 0, top: 0, width: 400, height: -1 }, 4, 2)).toEqual({ r: 0, c: 0 });
  });

  test("gridArea", () => expect(gridArea(R(0,0,2,2))).toBe("1 / 1 / 3 / 3"));

  test("resolveLayout cai em a2", () => {
    const bad = { ...L(4, 4, [R(0,0,2,2), R(1,1,2,2)]), id: "c1" };
    expect(resolveLayout(AUTOS, [], "d3")).toBe(AUTOS[5]);
    expect(resolveLayout(AUTOS, [], "zz")).toBe(AUTOS[1]);
    expect(resolveLayout(AUTOS, [bad], "c1")).toBe(AUTOS[1]);
    expect(resolveLayout([P4, P6], [], "p6")).toBe(P6);
    expect(resolveLayout([], [], "zz")).toEqual(FALLBACK_LAYOUT);
  });

  test("dragPreview", () => {
    expect(dragPreview(L(4, 4), { r: 1, c: 2 }, { r: 2, c: 3 })).toMatchObject({ ok: true, text: "juntando 2×2" });
    expect(dragPreview(L(4, 4), { r: 0, c: 0 }, { r: 0, c: 2 })).toMatchObject({ ok: true, text: "juntando 3×1" });
    expect(dragPreview(L(4, 4, [R(0,0,2,2)]), { r: 1, c: 1 }, { r: 2, c: 2 })).toMatchObject({ ok: false, text: "não dá: cruza outra junção" });
    expect(dragPreview(L(4, 4), { r: 1, c: 1 }, { r: 1, c: 1 })).toMatchObject({ ok: true, text: "" });
  });
});

describe("grade automática", () => {
  test("autoLayout sem destaque: a grade cols×rows", () => {
    expect(autoLayout(A(2), 4, 2)).toEqual({ ...A(2), cols: 4, rows: 2, merges: [] });
    expect(tileCount(autoLayout(A(3), 6, 3))).toBe(18);
  });

  test("autoLayout com destaque: o 1º quadro em 2×2 no canto", () => {
    const l = autoLayout(D(3), 6, 3);
    expect(l.merges).toEqual([R(0, 0, 2, 2)]);
    expect(tileCount(l)).toBe(15);
    expect(tilesOf(l)[0]).toEqual(R(0, 0, 2, 2));
    expect(layoutError(l)).toBeNull();
  });

  test("autoLayout com destaque sem espaço vira grade simples", () => {
    expect(autoLayout(D(2), 2, 2).merges).toEqual([]); // 2×2: o destaque seria o mural todo
    expect(autoLayout(D(2), 4, 1).merges).toEqual([]); // 1 linha
    expect(autoLayout(D(3), 2, 3).merges).toEqual([R(0, 0, 2, 2)]); // 2 colunas e 3 linhas cabe
  });

  test("canFeature: 2+ colunas, 2+ linhas e mais de 4 células", () => {
    expect(canFeature(2, 2)).toBe(false);
    expect(canFeature(3, 2)).toBe(true);
    expect(canFeature(2, 3)).toBe(true);
    expect(canFeature(8, 1)).toBe(false);
  });

  test("autoId acha o automático de r linhas, com ou sem destaque", () => {
    expect(autoId(AUTOS, 3, false)).toBe("a3");
    expect(autoId(AUTOS, 3, true)).toBe("d3");
    expect(autoId(AUTOS, 1, true)).toBeNull();
    expect(autoId(AUTOS, 5, false)).toBeNull();
    expect(autoId([P4, P6], 2, false)).toBeNull();
  });

  // Os presets do Ajustar (af, bf) também são auto com 2 linhas: a ordem da lista não pode decidir (achado do
  // Task M: o primeiro auto de 2 linhas ganhava).
  test("autoId ignora o Ajustar, em qualquer ordem dos presets", () => {
    const FIT: WallLayout = { id: FIT_ID, name: "Ajustar às tarefas", cols: 2, rows: 2, merges: [], auto: true };
    const FITD: WallLayout = { id: FIT_FEATURE_ID, name: "Ajustar com destaque", cols: 3, rows: 2, merges: [R(0, 0, 2, 2)], auto: true };
    for (const presets of [[FIT, FITD, A(2), D(2)], [A(2), D(2), FIT, FITD], [FITD, FIT, D(2), A(2)]]) {
      expect(autoId(presets, 2, false)).toBe("a2");
      expect(autoId(presets, 2, true)).toBe("d2");
    }
    expect(autoId([FIT, FITD], 2, false)).toBeNull();
    expect(autoId([FIT, FITD], 2, true)).toBeNull();
  });
});

describe("barra dos automáticos", () => {
  // Tela de mentira: cabem até maxRows linhas, com cols[r] colunas.
  const screen = (maxRows: number, cols: Record<number, number>) => (l: WallLayout): WallLayout => {
    if (!l.auto) return l;
    const r = Math.min(l.rows, maxRows);
    return autoLayout(l, cols[r], r);
  };
  const ULTRA = screen(4, { 1: 2, 2: 4, 3: 6, 4: 8 });
  const FHD = screen(4, { 1: 1, 2: 2, 3: 4, 4: 4 });
  const SMALL = screen(3, { 1: 1, 2: 2, 3: 2 });

  test("salvo a2 no ultrawide: 4 densidades, só a de 2 linhas apertada; destaque liga em d2", () => {
    const b = autoBar(AUTOS, A(2), ULTRA);
    expect(b.densities.map((d) => [d.rows, d.target, tileCount(d.shown), d.pressed])).toEqual([
      [1, "a1", 2, false],
      [2, "a2", 8, true],
      [3, "a3", 18, false],
      [4, "a4", 32, false],
    ]);
    expect(b.feature).toEqual({ on: false, target: "d2" });
  });

  test("salvo d2: as densidades levam o destaque (e a contagem dele); desligar volta a a2", () => {
    const b = autoBar(AUTOS, D(2), ULTRA);
    expect(b.densities.map((d) => [d.target, tileCount(d.shown)])).toEqual([["a1", 2], ["d2", 5], ["d3", 15], ["d4", 29]]);
    expect(b.feature).toEqual({ on: true, target: "a2" });
  });

  test("salvo d4 numa tela de 3 linhas: nada apertado, e desligar o destaque mantém 4 linhas", () => {
    const b = autoBar(AUTOS, D(4), SMALL);
    expect(b.densities.map((d) => d.rows)).toEqual([1, 2, 3]);
    expect(b.densities.some((d) => d.pressed)).toBe(false);
    expect(b.feature).toEqual({ on: true, target: "a4" });
  });

  test("salvo d2 no Full HD (2×2, sem espaço para o destaque): desligar continua possível e 3 linhas mantém o destaque", () => {
    const b = autoBar(AUTOS, D(2), FHD);
    expect(b.feature).toEqual({ on: true, target: "a2" });
    expect(b.densities.find((d) => d.rows === 3)?.target).toBe("d3");
  });

  test("salvo a2 no Full HD (2×2): o destaque não cabe, botão desligado", () => {
    expect(autoBar(AUTOS, A(2), FHD).feature).toEqual({ on: false, target: null });
  });

  test("salvo é um layout próprio: nada apertado, destaque desligado", () => {
    const mine = { ...L(3, 2), id: "c1" };
    const b = autoBar(AUTOS, mine, ULTRA);
    expect(b.densities.every((d) => !d.pressed)).toBe(true);
    expect(b.densities.map((d) => d.target)).toEqual(["a1", "a2", "a3", "a4"]);
    expect(b.feature).toEqual({ on: false, target: null });
  });

  const FIT: WallLayout = { id: FIT_ID, name: "Ajustar às tarefas", cols: 2, rows: 2, merges: [], auto: true };
  const FITD: WallLayout = { id: FIT_FEATURE_ID, name: "Ajustar com destaque", cols: 3, rows: 2, merges: [R(0, 0, 2, 2)], auto: true };
  const FITS = [...AUTOS, FIT, FITD];

  test("autoLayout preserva merge no Ajustar com destaque quando cabe", () => {
    expect(autoLayout(FITD, 4, 2).merges).toEqual([R(0, 0, 2, 2)]);
    expect(autoLayout(FITD, 2, 2).merges).toEqual([]);
  });

  test("salvo é o Ajustar: nenhuma densidade apertada, e o destaque liga o primo com merge", () => {
    const b = autoBar(FITS, FIT, ULTRA);
    expect(b.densities.map((d) => d.rows)).toEqual([1, 2, 3, 4]);
    expect(b.densities.every((d) => !d.pressed)).toBe(true);
    expect(b.feature).toEqual({ on: false, target: FIT_FEATURE_ID });
  });

  test("salvo é o Ajustar com destaque: desligar volta ao Ajustar, e as densidades levam o destaque", () => {
    const b = autoBar(FITS, FITD, ULTRA);
    expect(b.feature).toEqual({ on: true, target: FIT_ID });
    expect(b.densities.map((d) => [d.rows, d.target])).toEqual([[1, "a1"], [2, "d2"], [3, "d3"], [4, "d4"]]);
    expect(b.densities.every((d) => !d.pressed)).toBe(true);
  });

  test("Ajustar numa tela de uma linha: destaque não cabe, botão fica desligado", () => {
    const TIGHT = screen(1, { 1: 2 });
    expect(autoBar(FITS, FIT, TIGHT).feature).toEqual({ on: false, target: null });
  });

  test("presets sem automáticos: barra vazia", () => {
    expect(autoBar([P4, P6], P4, ULTRA)).toEqual({ densities: [], feature: null });
  });
});

// O a2 é o padrão do motor e também a escolha "2 linhas": não dá para separar os dois pelo que o motor
// guarda. O Mural passa ao Ajustar só enquanto este aparelho não viu escolha nenhuma (decided).
describe("fitByDefault", () => {
  test("a2 com tarefas nos quadros e sem escolha vista: passa ao Ajustar", () => {
    expect(fitByDefault(FALLBACK_LAYOUT.id, true, false)).toBe(true);
  });

  test("sem tarefa, com outro layout ou depois de uma escolha: fica como está", () => {
    expect(fitByDefault(FALLBACK_LAYOUT.id, false, false)).toBe(false);
    expect(fitByDefault("a3", true, false)).toBe(false);
    expect(fitByDefault(FIT_ID, true, false)).toBe(false);
    expect(fitByDefault(FALLBACK_LAYOUT.id, true, true)).toBe(false);
  });
});

// O botão Destaque desligado diz o motivo no title (a tela de toque também lê, por um aviso ao tocar).
describe("featureOffReason", () => {
  const screen = (maxRows: number, cols: Record<number, number>) => (l: WallLayout): WallLayout => {
    if (!l.auto) return l;
    const r = Math.min(l.rows, maxRows);
    return autoLayout(l, cols[r], r);
  };
  const ULTRA = screen(4, { 1: 2, 2: 4, 3: 6, 4: 8 });
  const FHD = screen(4, { 1: 1, 2: 2, 3: 4, 4: 4 });
  const FIT: WallLayout = { id: FIT_ID, name: "Ajustar", cols: 2, rows: 2, merges: [], auto: true };
  const FITD: WallLayout = { id: FIT_FEATURE_ID, name: "Ajustar com destaque", cols: 3, rows: 2, merges: [R(0, 0, 2, 2)], auto: true };
  const FITS = [...AUTOS, FIT, FITD];

  test("ligado, ou com espaço para ligar: sem motivo", () => {
    expect(featureOffReason(AUTOS, A(2), ULTRA)).toBe("");
    expect(featureOffReason(AUTOS, D(2), ULTRA)).toBe("");
    expect(featureOffReason(FITS, FIT, ULTRA)).toBe("");
  });

  test("grade 2×2: faltam quadradinhos além do destaque", () => {
    const why = featureOffReason(AUTOS, A(2), FHD);
    expect(why).toContain("mais de 4");
    expect(why).toContain("2×2");
  });

  test("uma linha ou uma coluna: diz qual falta e quanto a tela tem", () => {
    const oneRow = screen(1, { 1: 4 });
    expect(featureOffReason(FITS, FIT, oneRow)).toBe("Destaque precisa de 2 linhas ou mais; esta tela tem 1.");
    const oneCol = (l: WallLayout): WallLayout => (l.auto ? autoLayout(l, 1, l.rows) : l);
    expect(featureOffReason(AUTOS, A(3), oneCol)).toBe("Destaque precisa de 2 colunas ou mais; esta tela tem 1.");
  });

  test("layout próprio: o destaque só vale nos automáticos", () => {
    const mine = { ...L(3, 2), id: "c1" };
    expect(featureOffReason(AUTOS, mine, ULTRA)).toMatch(/autom[aá]ticos/);
  });

  test("presets sem destaque: não há botão, não há motivo", () => {
    expect(featureOffReason([P4, P6], P4, ULTRA)).toBe("");
  });

  test("cabe, mas o motor não tem o destaque dessa densidade", () => {
    const noD3 = AUTOS.filter((p) => p.id !== "d3");
    expect(featureOffReason(noD3, A(3), ULTRA)).toContain("Este motor não tem Destaque");
  });
});

// A barra do Mural: o chip do Ajustar lê "N quadros, M em uso" (dois pontos seguidos liam como erro de
// digitação), e os botões de linhas dizem o que o toque faz sem repetir a contagem que já está na nota.
describe("textos da barra do Mural", () => {
  test("Ajustar: quadros e tarefas iguais, ou quadros e quantos estão em uso", () => {
    expect(fitButtonText(false, 4, 4)).toBe("Ajustar às tarefas: 4 quadros para 4 tarefas");
    expect(fitButtonText(false, 1, 1)).toBe("Ajustar às tarefas: 1 quadro para 1 tarefa");
    expect(fitButtonText(false, 6, 4)).toBe("Ajustar às tarefas: 6 quadros, 4 em uso");
  });

  test("Ajustar com destaque diz que o destaque está ligado, sem segundo dois pontos", () => {
    expect(fitButtonText(true, 5, 5)).toBe("Ajustar às tarefas com destaque: 5 quadros para 5 tarefas");
    expect(fitButtonText(true, 7, 5)).toBe("Ajustar às tarefas com destaque: 7 quadros, 5 em uso");
    for (const t of [fitButtonText(false, 6, 4), fitButtonText(true, 7, 5)]) expect(t.split(":").length - 1).toBe(1);
  });

  test("botão de linhas: número de linhas e quantos quadros ele dá nesta tela", () => {
    expect(densityText(1, 2)).toBe("1 linha: 2 quadros");
    expect(densityText(3, 18)).toBe("3 linhas: 18 quadros");
    expect(densityText(2, 1)).toBe("2 linhas: 1 quadro");
  });

  test("os avisos do quadro usam as palavras do glossário: tarefa, nunca sessão", () => {
    for (const t of [EMPTY_TILE_MSG, GONE_TILE_MSG]) {
      expect(t).not.toMatch(/sess[aã]o|sess[oõ]es|workspace|alias/i);
      expect(t).toMatch(/tarefa/i);
    }
    // O Mural deixou de ser só arrastar: o aviso diz o caminho do ⋯ e o do arrasto.
    expect(EMPTY_TILE_MSG).toMatch(/Pôr no Mural/);
    expect(EMPTY_TILE_MSG).toMatch(/arraste/i);
  });
});
