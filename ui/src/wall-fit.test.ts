import { describe, expect, test } from "vitest";
import { backoffDelay } from "./reconnect";
import {
  ConnectQueue,
  TILE_FONT_MIN,
  attemptAfterLive,
  canConnect,
  fitScale,
  gridBox,
  chooseTileFont,
  fitTileCells,
  autoCols,
  fitDims,
  FIT_MAX_ROWS,
  FIT_RATIO_MIN,
  tileMinBox,
  TILE_CHROME_H,
  TILE_CHROME_H_COARSE,
  tileChromeH,
  AUTO_MAX_COLS,
  CELL_RATIO_TARGET,
  TILE_MIN_BOX,
  WALL_BAR_H,
  WALL_BAR_H_COARSE,
  barHeightGuess,
  WALL_GRID_GAP,
} from "./wall-fit";

test("fitScale reduz e nunca amplia", () => {
  expect(fitScale(800, 400, 400, 400)).toBe(0.5);
  expect(fitScale(800, 400, 400, 100)).toBe(0.25);
  expect(fitScale(800, 400, 1600, 800)).toBe(1);
  expect(fitScale(0, 0, 100, 100)).toBe(1);
  expect(fitScale(800, 400, 0, 0)).toBe(1);
});
test("ConnectQueue respeita o limite, done repetido e cancel", () => {
  const q = new ConnectQueue(2);
  const ran: number[] = [];
  const dones: (() => void)[] = [];
  for (let i = 0; i < 4; i++) q.push((done) => { ran.push(i); dones.push(done); });
  expect(ran).toEqual([0, 1]); expect(q.running).toBe(2); expect(q.waiting).toBe(2);
  dones[0]();                                 // libera uma vaga: roda a 2
  expect(ran).toEqual([0, 1, 2]);
  dones[0]();                                 // repetido: nada
  expect(ran).toEqual([0, 1, 2]); expect(q.running).toBe(2);
  const cancel = q.push(() => ran.push(99));
  cancel(); expect(q.waiting).toBe(1);        // só a 3 esperando
  dones[1](); expect(ran).toEqual([0, 1, 2, 3]);
  dones[2](); dones[3]();
  expect(ran).toEqual([0, 1, 2, 3]); expect(q.running).toBe(0); expect(q.waiting).toBe(0);
});
test("canConnect recusa 0 e fora de 1..1000 (limite do motor)", () => {
  expect(canConnect(0, 24)).toBe(false);
  expect(canConnect(80, 0)).toBe(false);
  expect(canConnect(0, 0)).toBe(false);
  expect(canConnect(1, 1)).toBe(true);
  expect(canConnect(1000, 1000)).toBe(true);
  expect(canConnect(1001, 24)).toBe(false);
  expect(canConnect(80.5, 24)).toBe(false);
  expect(canConnect(Number.NaN, 24)).toBe(false);
});

test("libera a vaga uma vez só: primeira mensagem e fechamento juntos", () => {
  const q = new ConnectQueue(1);
  const ran: string[] = [];
  const slot: { done?: () => void } = {};
  q.push((done) => { ran.push("a"); slot.done = done; });
  q.push(() => { ran.push("b"); });
  expect(ran).toEqual(["a"]); expect(q.waiting).toBe(1);
  slot.done!(); slot.done!();                 // mensagem e close: a segunda chamada não faz nada
  expect(ran).toEqual(["a", "b"]); expect(q.running).toBe(1); expect(q.waiting).toBe(0);
});
test("task que chama done() dentro do push não trava a fila", () => {
  const q = new ConnectQueue(1);
  const ran: number[] = [];
  q.push((done) => { ran.push(1); done(); });
  expect(ran).toEqual([1]); expect(q.running).toBe(0); expect(q.waiting).toBe(0);
  q.push(() => { ran.push(2); });
  expect(ran).toEqual([1, 2]); expect(q.running).toBe(1);
});
test("attemptAfterLive zera só na passagem de parado para ao vivo", () => {
  expect(attemptAfterLive(3, false, true)).toBe(0);
  expect(attemptAfterLive(3, true, true)).toBe(3);   // setLive(true) repetido não zera
  expect(attemptAfterLive(3, true, false)).toBe(3);
  expect(attemptAfterLive(3, false, false)).toBe(3);
});
test("setLive(true) a cada pintura deixa o backoff crescer", () => {
  let live = false;
  let attempt = 0;
  const setLive = (on: boolean): void => {
    attempt = attemptAfterLive(attempt, live, on);
    live = on;
  };
  const delays: number[] = [];
  setLive(true);
  for (let i = 0; i < 6; i++) {
    delays.push(backoffDelay(attempt));
    attempt += 1;                             // uma tentativa falha
    setLive(true);                            // a pintura chama de novo
  }
  expect(delays).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
});

// Sessão que acabou (exit) segue "ao vivo" no quadro: a tela manda setLive(true) a cada pintura,
// e isso não pode zerar a espera (senão reconecta a cada pintura, sem backoff).
test("sessão que acabou não zera a espera quando a tela manda setLive(true) de novo", () => {
  let live = true;
  let attempt = 3; // já houve algumas tentativas com backoff
  const apply = (on: boolean) => {
    attempt = attemptAfterLive(attempt, live, on);
    live = on;
  };
  // exit: o quadro fecha o socket e agenda a retentativa, sem live = false
  apply(true);
  expect(attempt).toBe(3);
  expect(backoffDelay(attempt)).toBe(4000);
  // pinturas seguintes
  apply(true);
  apply(true);
  expect(attempt).toBe(3);
  // só uma passagem real de parado para ao vivo zera
  apply(false);
  apply(true);
  expect(attempt).toBe(0);
});

test("gridBox: célula larga demais vira 16:10 (altura cheia, largura reduzida)", () => {
  const { w, h } = gridBox(1674, 847, 2, 2, 2);
  expect(h).toBe(847);
  expect(w).toBeLessThan(1674);
  const ratio = ((w - 2) / 2) / ((h - 2) / 2);
  expect(ratio).toBeGreaterThanOrEqual(1.59);
  expect(ratio).toBeLessThanOrEqual(1.61);
});
test("gridBox: razão natural entre 4:3 e 16:10 fica como está", () => {
  expect(gridBox(1674, 847, 4, 3, 2)).toEqual({ w: 1674, h: 847 });
});
test("gridBox: célula alta demais reduz a altura para 4:3", () => {
  const { w, h } = gridBox(800, 900, 2, 2, 2);
  expect(w).toBe(800);
  expect(h).toBeLessThan(900);
  const ratio = ((w - 2) / 2) / ((h - 2) / 2);
  expect(ratio).toBeGreaterThanOrEqual(4 / 3 - 0.01);
  expect(ratio).toBeLessThanOrEqual(4 / 3 + 0.01);
});
test("gridBox: medida de área inválida vira 0 na dimensão ruim", () => {
  expect(gridBox(0, 500, 2, 2, 2)).toEqual({ w: 0, h: 500 });
  expect(gridBox(Number.NaN, 500, 2, 2, 2)).toEqual({ w: 0, h: 500 });
});
// Altura da célula por letra, medida pelo xterm 6.0.0 no Chrome 155 / Windows com a FONT_FAMILY de
// terminal.ts. Não é linear: a altura da fonte sai em inteiros. A largura é 0.5859375 x letra.
const MEASURED_H: Record<number, number> = {
  8: 9, 9: 10, 10: 11, 11: 13, 12: 14, 13: 15, 14: 16, 15: 18, 16: 19, 17: 20, 18: 21,
  19: 22, 20: 24, 21: 24, 22: 25, 23: 26, 24: 28,
};
const ADV1 = 0.5859375;
const cellAt = (f: number): { w: number; h: number } => ({ w: ADV1 * f, h: MEASURED_H[f] });

test("chooseTileFont: tamanho normal fica na letra base", () => {
  expect(chooseTileFont(677, 14, ADV1)).toBe(14);
});
test("chooseTileFont: desce a letra até 11 para caber 60 colunas", () => {
  expect(chooseTileFont(338, 14, ADV1)).toBe(TILE_FONT_MIN);
  expect(chooseTileFont(400, 14, ADV1)).toBe(11);
});
test("chooseTileFont: base menor que 11 não desce nem sobe", () => {
  expect(chooseTileFont(500, 10, ADV1)).toBe(10);
});
test("chooseTileFont: medida inválida fica na letra base", () => {
  expect(chooseTileFont(Number.NaN, 14, ADV1)).toBe(14);
});
test("fitTileCells: quadro minúsculo fica com 2x2", () => {
  expect(fitTileCells(10, 10, { w: 6.445, h: 13 }, 1)).toEqual({ cols: 2, rows: 2 });
});
test("fitTileCells: colunas e linhas limitadas a 1000", () => {
  expect(fitTileCells(100000, 100000, { w: 0.6, h: 1.2 }, 1)).toEqual({ cols: 1000, rows: 1000 });
});
test("fitTileCells: medida inválida cai no padrão 80 x 24", () => {
  expect(fitTileCells(Number.NaN, 300, { w: 6, h: 13 }, 1)).toEqual({ cols: 80, rows: 24 });
});
test("caso do revisor: caixa 400x600, dpr 1.25 cabe (letra 11, 44 linhas, tela 598 px)", () => {
  const font = chooseTileFont(400, 14, ADV1);
  expect(font).toBe(11);
  const g = fitTileCells(400, 600, cellAt(font), 1.25);
  expect(g).toEqual({ cols: 62, rows: 44 });
  expect(Math.round((Math.ceil(cellAt(font).h * 1.25) * g.rows) / 1.25)).toBeLessThanOrEqual(600);
});
test("caso do revisor: caixa 375x190, dpr 1.5 cabe (tela 187 px)", () => {
  const font = chooseTileFont(375, 14, ADV1);
  const g = fitTileCells(375, 190, cellAt(font), 1.5);
  expect(g).toEqual({ cols: 58, rows: 14 });
  expect(Math.round((Math.ceil(cellAt(font).h * 1.5) * g.rows) / 1.5)).toBeLessThanOrEqual(190);
});
test("sweep com alturas medidas por letra, dpr 1, 1.25, 1.5 e 2: a tela nunca passa da caixa", () => {
  const failures: string[] = [];
  for (const dpr of [1, 1.25, 1.5, 2]) {
    for (let w = 300; w <= 1000; w += 1) {
      for (let hh = 150; hh <= 1000; hh += 3) {
        const font = chooseTileFont(w, 14, ADV1);
        const cell = cellAt(font);
        const g = fitTileCells(w, hh, cell, dpr);
        // Tela do renderer: largura = round(largura da célula * colunas); altura = round(linha_dev * linhas / dpr).
        const screenW = Math.round(cell.w * g.cols);
        const screenH = Math.round((Math.ceil(cell.h * dpr) * g.rows) / dpr);
        if (screenW > w || screenH > hh) failures.push(`dpr ${dpr} caixa ${w}x${hh} letra ${font}`);
      }
    }
  }
  expect(failures.slice(0, 5)).toEqual([]);
});

// Grade automática: com r linhas, as colunas que deixam a célula mais perto de ~4:3–16:10.
// Gap de .wall-grid (WALL_GRID_GAP). Áreas do Mural com o menu aberto (240 px).
describe("autoCols", () => {
  test("quadro mínimo: 60 colunas e 14 linhas na letra de 11 px, com bordas e cabeçalho (14 × 13 + 34)", () => {
    expect(TILE_MIN_BOX).toEqual({ w: 389, h: 216 });
  });

  test("ultrawide 3440×1440 (área 3200×1170): 2, 4, 6 e 8 colunas", () => {
    expect([1, 2, 3, 4].map((r) => autoCols(3200, 1170, r, WALL_GRID_GAP, TILE_MIN_BOX))).toEqual([2, 4, 6, 8]);
  });

  test("Full HD (área 1680×990): 1, 2, 4 e 4 colunas", () => {
    expect([1, 2, 3, 4].map((r) => autoCols(1680, 990, r, WALL_GRID_GAP, TILE_MIN_BOX))).toEqual([1, 2, 4, 4]);
  });

  test("célula sai entre 4:3 e 16:10 no ultrawide", () => {
    for (const r of [1, 2, 3, 4]) {
      const c = autoCols(3200, 1170, r, WALL_GRID_GAP, TILE_MIN_BOX);
      const ratio = ((3200 - WALL_GRID_GAP * (c - 1)) / c) / ((1170 - WALL_GRID_GAP * (r - 1)) / r);
      expect(ratio).toBeGreaterThanOrEqual(4 / 3);
      expect(ratio).toBeLessThanOrEqual(1.6);
    }
  });

  test("Full HD em janela de 945 px (área 1680×854): 1, 3 e 4 colunas; 4 linhas não cabem", () => {
    expect([1, 2, 3, 4].map((r) => autoCols(1680, 854, r, WALL_GRID_GAP, TILE_MIN_BOX))).toEqual([1, 3, 4, 0]);
    expect(autoCols(1674, 849, 4, WALL_GRID_GAP, TILE_MIN_BOX)).toBe(0);
  });

  test("a célula que a tela mostra (depois de gridBox) nunca fica abaixo do mínimo", () => {
    for (let w = 800; w <= 3600; w += 37) {
      for (let hh = 500; hh <= 1500; hh += 29) {
        for (const r of [1, 2, 3, 4]) {
          const c = autoCols(w, hh, r, WALL_GRID_GAP, TILE_MIN_BOX);
          if (c === 0) continue;
          const g = gridBox(w, hh, c, r, WALL_GRID_GAP);
          expect((g.w - WALL_GRID_GAP * (c - 1)) / c).toBeGreaterThanOrEqual(TILE_MIN_BOX.w - 1);
          expect((g.h - WALL_GRID_GAP * (r - 1)) / r).toBeGreaterThanOrEqual(TILE_MIN_BOX.h - 1);
        }
      }
    }
  });

  test("tileMinBox segue a fonte medida; medida inválida usa a da Cascadia", () => {
    expect(tileMinBox(0.6)).toEqual({ w: 398, h: 216 });
    expect(tileMinBox(Number.NaN)).toEqual(TILE_MIN_BOX);
    expect(tileMinBox(0)).toEqual(TILE_MIN_BOX);
  });

  test("largura menor que o quadro mínimo: 0", () => {
    expect(autoCols(300, 900, 1, WALL_GRID_GAP, TILE_MIN_BOX)).toBe(0);
  });

  test("altura menor que o quadro mínimo: 0", () => {
    expect(autoCols(3000, 400, 2, WALL_GRID_GAP, TILE_MIN_BOX)).toBe(0);
  });

  test("empate: fica com menos colunas", () => {
    // 1 coluna dá alvo·√2 e 2 colunas dão alvo/√2: a mesma distância.
    const w = 100 * CELL_RATIO_TARGET * Math.SQRT2;
    expect(autoCols(w, 100, 1, 0, { w: 1, h: 1 })).toBe(1);
  });

  test("nunca passa de AUTO_MAX_COLS", () => {
    expect(AUTO_MAX_COLS).toBe(8);
    expect(autoCols(100000, 1000, 1, 0, { w: 1, h: 1 })).toBe(8);
  });

  test("medidas inválidas: 0", () => {
    expect(autoCols(Number.NaN, 900, 1, WALL_GRID_GAP, TILE_MIN_BOX)).toBe(0);
    expect(autoCols(1600, 0, 1, WALL_GRID_GAP, TILE_MIN_BOX)).toBe(0);
    expect(autoCols(1600, 900, 0, WALL_GRID_GAP, TILE_MIN_BOX)).toBe(0);
  });
});

// Área medida a 1440×900 com o menu de 240 px aberto: .wall-fit de 1200×804, menos 4 + 4 do padding da grade.
const DESK = { w: 1192, h: 796 };

describe("fitDims (Ajustar às tarefas)", () => {
  test("seis sessões: 3×2 sem quadro vazio, célula quadrada aceita", () => {
    expect(fitDims(DESK.w, DESK.h, 6, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 3, rows: 2 });
  });

  test("uma sessão: um quadro na tela toda", () => {
    expect(fitDims(DESK.w, DESK.h, 1, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 1, rows: 1 });
  });

  test("duas sessões: lado a lado, e não empilhadas (sobra menos tela)", () => {
    expect(fitDims(DESK.w, DESK.h, 2, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 2, rows: 1 });
  });

  test("no telão, sete sessões dão 4×2 (um vazio) em vez de 3×3 (dois vazios)", () => {
    expect(fitDims(2000, 802, 7, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 4, rows: 2 });
  });

  test("na tela menor, o piso de 60 colunas manda mais que o quadro vazio", () => {
    // Quatro colunas dariam célula de 296 px: menos de 60 colunas na letra mínima. Vai de 3×3.
    expect(fitDims(DESK.w, DESK.h, 7, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 3, rows: 3 });
  });

  test("nada cabe no mínimo legível: 0×0 e quem chama volta às linhas do preset", () => {
    expect(fitDims(DESK.w, DESK.h, 16, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 0, rows: 0 });
  });

  test("n ou área inválidos: 0×0", () => {
    expect(fitDims(DESK.w, DESK.h, 0, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 0, rows: 0 });
    expect(fitDims(0, DESK.h, 4, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 0, rows: 0 });
    expect(fitDims(DESK.w, DESK.h, Number.NaN, WALL_GRID_GAP, TILE_MIN_BOX)).toEqual({ cols: 0, rows: 0 });
  });

  test("nunca passa de FIT_MAX_ROWS linhas", () => {
    expect(FIT_MAX_ROWS).toBe(4);
    const d = fitDims(2000, 1400, 12, 2, { w: 100, h: 100 });
    expect(d.rows).toBeLessThanOrEqual(FIT_MAX_ROWS);
  });

  test("célula mais alta que larga (0,6) vale no Ajustar e não vale na grade de linhas", () => {
    expect(FIT_RATIO_MIN).toBe(0.6);
    expect(gridBox(1000, 1000, 2, 2, 0, FIT_RATIO_MIN)).toEqual({ w: 1000, h: 1000 });
    expect(gridBox(1200, 750, 2, 1, 0, FIT_RATIO_MIN)).toEqual({ w: 1200, h: 750 });
    expect(gridBox(1000, 1000, 2, 2, 0)).toEqual({ w: 1000, h: 750 });
  });
});

// No toque o cabeçalho do quadro tem botões de 44 px (§5.1), então o quadro mínimo é mais alto: a conta de
// quantos quadros cabem usa o cabeçalho que o aparelho vai mostrar. styles.test.ts amarra os dois valores ao CSS.
describe("cabeçalho do quadro no toque", () => {
  test("tileChromeH: 34 com mouse, 50 com toque (borda 2 + padding 4 + botão de 28 ou de 44)", () => {
    expect(TILE_CHROME_H).toBe(34);
    expect(TILE_CHROME_H_COARSE).toBe(50);
    expect(tileChromeH(false)).toBe(TILE_CHROME_H);
    expect(tileChromeH(true)).toBe(TILE_CHROME_H_COARSE);
  });

  test("tileMinBox: sem o segundo argumento é o do mouse; no toque só a altura sobe, pela diferença do cabeçalho", () => {
    expect(tileMinBox(0.5859375)).toEqual(TILE_MIN_BOX);
    expect(tileMinBox(0.5859375, false)).toEqual(TILE_MIN_BOX);
    const touch = tileMinBox(0.5859375, true);
    expect(touch.w).toBe(TILE_MIN_BOX.w);
    expect(touch.h).toBe(TILE_MIN_BOX.h + (TILE_CHROME_H_COARSE - TILE_CHROME_H));
    expect(tileMinBox(Number.NaN, true)).toEqual(tileMinBox(0.5859375, true));
  });

  // Fold aberto: o quadro mínimo do toque pede mais altura e nunca mais quadros que o do mouse.
  test("a mesma tela comporta no toque no máximo as colunas do mouse, e a altura mínima do quadro vale", () => {
    for (const [w, h] of [[690, 830], [884, 1000], [1035, 1243]]) {
      for (const r of [1, 2, 3, 4]) {
        const mouse = autoCols(w, h, r, WALL_GRID_GAP, tileMinBox(0.5859375, false));
        const touch = autoCols(w, h, r, WALL_GRID_GAP, tileMinBox(0.5859375, true));
        expect(touch, `${w}x${h} ${r} linhas`).toBeLessThanOrEqual(mouse);
        if (touch > 0) expect((h - WALL_GRID_GAP * (r - 1)) / r).toBeGreaterThanOrEqual(tileMinBox(0.5859375, true).h);
      }
    }
  });
});

// A barra do Mural no toque é mais alta (botões de 44 px): o chute de antes de ela estar na tela precisa disso.
// styles.test.ts amarra os dois valores ao CSS.
describe("barHeightGuess", () => {
  test("45 com mouse e 57 no toque (botão de 32 ou de 44, padding 6 + 6 e 1 da borda)", () => {
    expect(WALL_BAR_H).toBe(45);
    expect(WALL_BAR_H_COARSE).toBe(57);
    expect(barHeightGuess(false)).toBe(WALL_BAR_H);
    expect(barHeightGuess(true)).toBe(WALL_BAR_H_COARSE);
  });

  test("no toque a barra nunca é menor que no mouse", () => {
    expect(barHeightGuess(true)).toBeGreaterThan(barHeightGuess(false));
  });
});
