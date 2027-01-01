// Regras puras do terminal de quadro do mural: escala, fila de conexão e tamanho aceito.
// Sem DOM e sem xterm: testado no vitest (ambiente node).

// Quantos quadros conectam ao mesmo tempo.
export const WALL_CONNECT_LIMIT = 3;
export const TILE_SCROLLBACK = 1000;
// Prazo para o anexo dar a primeira mensagem (ou cair). O motor abre o WebSocket antes da
// discagem SSH; ela tem 10 s de TCP + handshake (sshx/dial.go) e depois vem sessão e PTY.
// 30 s cobre isso com folga; passando, o socket é descartado e a vaga volta.
export const TILE_OPEN_DEADLINE_MS = 30_000;
// Bytes que chegam antes de o xterm abrir (quadro fora do documento). Passando do limite,
// descarta os mais antigos: o anexo do tmux repinta a tela inteira, então o recente basta.
export const TILE_PENDING_MAX_BYTES = 256 * 1024;

// cols/rows aceitos pelo motor: inteiros de 1 a 1000. Sessão sem painel vem com 0.
const MOTOR_DIM_MAX = 1000;

export function canConnect(cols: number, rows: number): boolean {
  return (
    Number.isInteger(cols) && Number.isInteger(rows) &&
    cols >= 1 && cols <= MOTOR_DIM_MAX &&
    rows >= 1 && rows <= MOTOR_DIM_MAX
  );
}

// min(1, boxW/natW, boxH/natH); qualquer medida <= 0 (ou NaN) -> 1. Nunca amplia.
export function fitScale(natW: number, natH: number, boxW: number, boxH: number): number {
  if (!(natW > 0) || !(natH > 0) || !(boxW > 0) || !(boxH > 0)) return 1;
  return Math.min(1, boxW / natW, boxH / natH);
}

// Razão largura/altura de uma célula da grade do mural: entre 4:3 e 16:10.
export const CELL_RATIO_MIN = 4 / 3;
export const CELL_RATIO_MAX = 16 / 10;
// Letra do quadro nunca abaixo de 11 px; colunas mínimas antes de descer a letra.
export const TILE_FONT_MIN = 11;
export const TILE_MIN_COLS = 60;

// Folga contra erro de ponto flutuante: 87,0000000001 vira 87, não 86.
const FLOOR_EPS = 1e-6;

const TILE_FALLBACK_COLS = 80;
const TILE_FALLBACK_ROWS = 24;
const TILE_DIM_MIN = 2;
const TILE_DIM_MAX = 1000;

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

// Tamanho (px) da grade dentro da área, com células entre ratioMin e CELL_RATIO_MAX. Reduz só uma
// dimensão. ratioMin: CELL_RATIO_MIN (4:3) nas grades de linhas; FIT_RATIO_MIN no "Ajustar", onde a
// célula quadrada é boa em vez de sobra na tela. Medida de área inválida: a dimensão ruim vira 0.
export function gridBox(
  areaW: number, areaH: number, cols: number, rows: number, gapPx: number, ratioMin = CELL_RATIO_MIN,
): { w: number; h: number } {
  if (!positive(areaW) || !positive(areaH)) {
    return { w: positive(areaW) ? areaW : 0, h: positive(areaH) ? areaH : 0 };
  }
  const c = Math.max(1, Math.floor(cols) || 1);
  const r = Math.max(1, Math.floor(rows) || 1);
  const gap = Number.isFinite(gapPx) && gapPx > 0 ? gapPx : 0;
  const floor = positive(ratioMin) ? ratioMin : CELL_RATIO_MIN;
  let cw = Math.max(0, (areaW - gap * (c - 1)) / c);
  let ch = Math.max(0, (areaH - gap * (r - 1)) / r);
  if (ch > 0 && cw / ch > CELL_RATIO_MAX) cw = ch * CELL_RATIO_MAX;
  else if (cw > 0 && cw / ch < floor) ch = cw / floor;
  return {
    w: Math.floor(cw * c + gap * (c - 1)),
    h: Math.floor(ch * r + gap * (r - 1)),
  };
}

// Grade automática (presets "auto"): a tela escolhe as colunas para as linhas pedidas.
// Alvo da célula: média geométrica de 4:3 e 16:10 (~1,46), o meio da faixa de gridBox.
export const CELL_RATIO_TARGET = Math.sqrt(CELL_RATIO_MIN * CELL_RATIO_MAX);
// O mesmo lado máximo das grades salvas (wall-model MAX_SIDE).
export const AUTO_MAX_COLS = 8;
export const TILE_MIN_ROWS = 14;
// Largura do caractere por 1 px de letra na fonte do terminal (medida: 0,5859375·f) e altura da
// linha na letra mínima (11 px dá 13 px no xterm). Os mesmos números dos testes de fitTileCells.
const CHAR_W_PER_PX = 0.5859375;
const ROW_H_AT_FONT_MIN = 13;
// Bordas (1 px de cada lado) e cabeçalho do quadro: .tile, e .tile-head com 2 + 2 de padding em volta
// dos botões ✕ e ⤢ de 28 px (.tile-x, .tile-zoom). 2 + 2 + 28 + 2 = 34. styles.test.ts confere no CSS.
export const TILE_CHROME_W = 2;
export const TILE_CHROME_H = 34;
// No toque (pointer: coarse) os botões do cabeçalho têm 44 px (§5.1): 2 + 2 + 44 + 2 = 50.
export const TILE_CHROME_H_COARSE = 50;

// O cabeçalho que o aparelho vai mostrar: coarse vem de matchMedia("(pointer: coarse)") no ponto de uso.
export function tileChromeH(coarse: boolean): number {
  return coarse ? TILE_CHROME_H_COARSE : TILE_CHROME_H;
}
// Gap da grade do Mural (.wall-grid em styles.css; styles.test.ts confere).
export const WALL_GRID_GAP = 3;
// Altura da barra do Mural (.wall-bar: o botão de 32 px + 6 + 6 do --pad-strip + 1 da borda), para
// estimar a área com o Mural escondido. styles.test.ts confere no CSS.
export const WALL_BAR_H = 45;
// No toque (pointer: coarse) o botão mais alto da barra tem 44 px (§5.1): 44 + 6 + 6 + 1 = 57.
export const WALL_BAR_H_COARSE = 57;

// A altura da barra que o aparelho vai mostrar, antes de ela estar na tela e ser medida.
export function barHeightGuess(coarse: boolean): number {
  return coarse ? WALL_BAR_H_COARSE : WALL_BAR_H;
}
// Menor quadro legível: TILE_MIN_COLS × TILE_MIN_ROWS na letra mínima, mais bordas e cabeçalho.
// charWPerPx: largura do caractere por 1 px de letra, medida na fonte que o aparelho usa (a
// ui-monospace do iPad é mais larga que a Cascadia). Medida inválida: a da Cascadia.
// coarse: o aparelho é de toque, com cabeçalho de 50 px em vez de 34 (padrão: mouse).
export function tileMinBox(charWPerPx: number, coarse = false): { w: number; h: number } {
  const k = positive(charWPerPx) ? charWPerPx : CHAR_W_PER_PX;
  return {
    w: Math.ceil(TILE_MIN_COLS * k * TILE_FONT_MIN - FLOOR_EPS) + TILE_CHROME_W,
    h: TILE_MIN_ROWS * ROW_H_AT_FONT_MIN + tileChromeH(coarse),
  };
}
export const TILE_MIN_BOX = tileMinBox(CHAR_W_PER_PX);

// Colunas da grade automática com `rows` linhas na área: entre as que deixam cada célula (depois da
// redução de gridBox) com pelo menos `min`, a de célula mais perto de CELL_RATIO_TARGET.
// Empate: menos colunas. 0 se nenhuma cabe.
export function autoCols(
  areaW: number, areaH: number, rows: number, gapPx: number, min: { w: number; h: number },
): number {
  if (!positive(areaW) || !positive(areaH) || !Number.isInteger(rows) || rows < 1) return 0;
  const gap = Number.isFinite(gapPx) && gapPx > 0 ? gapPx : 0;
  const ch = (areaH - gap * (rows - 1)) / rows;
  if (!(ch >= min.h)) return 0;
  let best = 0;
  let bestDist = Infinity;
  for (let c = 1; c <= AUTO_MAX_COLS; c++) {
    const cw = (areaW - gap * (c - 1)) / c;
    // O mínimo vale para a célula que a tela mostra: gridBox a deixa entre 4:3 e 16:10.
    // As duas medidas só diminuem com mais colunas, então a primeira que não cabe encerra.
    const shownW = Math.min(cw, ch * CELL_RATIO_MAX);
    const shownH = Math.min(ch, cw / CELL_RATIO_MIN);
    if (!(shownW >= min.w && shownH >= min.h)) break;
    const dist = Math.abs(Math.log(cw / ch / CELL_RATIO_TARGET));
    if (dist < bestDist - 1e-9) {
      best = c;
      bestDist = dist;
    }
  }
  return best;
}

// --- grade "Ajustar às tarefas" (preset af): linhas E colunas saem de quantas sessões há ---

// No Ajustar a célula pode ficar mais alta que larga (até 0,6) para aproveitar altura em split 2×1.
export const FIT_RATIO_MIN = 0.6;
// Mais de quatro linhas de quadro ninguém escolhe de propósito; o Ajustar também não passa.
export const FIT_MAX_ROWS = 4;

// Grade que cobre `n` sessões na área com o menor desperdício.
// 1ª rodada: célula dentro da faixa (1:1 a 16:10) → a grade preenche a área inteira. Vale, nesta
// ordem, ter menos quadros vazios; depois célula maior; depois célula mais perto de CELL_RATIO_TARGET.
// 2ª rodada (nada na faixa): aceita célula fora da faixa e escolhe a que menos tela deixa vazia.
// Nada cabe no mínimo legível → {cols: 0, rows: 0}, e quem chama volta às linhas do preset.
export function fitDims(
  areaW: number, areaH: number, n: number, gapPx: number, min: { w: number; h: number },
  maxRows = FIT_MAX_ROWS,
): { cols: number; rows: number } {
  if (!positive(areaW) || !positive(areaH) || !Number.isFinite(n) || n < 1) return { cols: 0, rows: 0 };
  const gap = Number.isFinite(gapPx) && gapPx > 0 ? gapPx : 0;
  const cap = Math.min(AUTO_MAX_COLS, Math.max(1, Math.floor(maxRows) || 1));
  interface Try { cols: number; rows: number; empties: number; area: number; off: number; waste: number }
  const inBand: Try[] = [];
  const offBand: Try[] = [];
  for (let rows = 1; rows <= cap; rows++) {
    const ch = (areaH - gap * (rows - 1)) / rows;
    // Menos altura por linha a cada linha a mais: se esta não cabe, as seguintes tampouco.
    if (!(ch >= min.h)) break;
    const cols = Math.max(1, Math.min(AUTO_MAX_COLS, Math.ceil(n / rows)));
    const cw = (areaW - gap * (cols - 1)) / cols;
    if (!(cw >= min.w)) continue;
    const ratio = cw / ch;
    const shown = gridBox(areaW, areaH, cols, rows, gap, FIT_RATIO_MIN);
    const t: Try = {
      cols,
      rows,
      empties: cols * rows - n,
      area: cw * ch,
      off: Math.abs(Math.log(ratio / CELL_RATIO_TARGET)),
      waste: areaW * areaH - shown.w * shown.h,
    };
    if (ratio >= FIT_RATIO_MIN && ratio <= CELL_RATIO_MAX) inBand.push(t);
    else offBand.push(t);
  }
  const pick = (list: Try[], by: (a: Try, b: Try) => number): { cols: number; rows: number } => {
    list.sort(by);
    return { cols: list[0].cols, rows: list[0].rows };
  };
  if (inBand.length > 0) return pick(inBand, (a, b) => a.empties - b.empties || b.area - a.area || a.off - b.off);
  if (offBand.length > 0) return pick(offBand, (a, b) => a.waste - b.waste || a.empties - b.empties || b.area - a.area);
  return { cols: 0, rows: 0 };
}

// Célula de caractere em px CSS, na letra em que foi medida. A altura não é linear na letra
// (o xterm mede a altura da fonte em inteiros), então a linha só vale na letra escolhida.
export interface CellPx {
  w: number;
  h: number;
}

// Letra do quadro: desce de 1 em 1 (até TILE_FONT_MIN) enquanto couber menos de TILE_MIN_COLS
// colunas. cellW1 = largura da célula por 1 px de letra (a largura é linear na letra).
export function chooseTileFont(boxW: number, baseFont: number, cellW1: number): number {
  if (!positive(boxW) || !positive(baseFont) || !positive(cellW1)) return baseFont;
  const clampDim = (n: number): number =>
    Math.min(TILE_DIM_MAX, Math.max(TILE_DIM_MIN, Math.floor(n + FLOOR_EPS)));
  const colsAt = (f: number): number => clampDim(boxW / (cellW1 * f));
  let font = baseFont;
  while (font > TILE_FONT_MIN && colsAt(font) < TILE_MIN_COLS) {
    font = Math.max(TILE_FONT_MIN, font - 1);
  }
  return font;
}

// Colunas e linhas que cabem na caixa, com a célula MEDIDA na letra escolhida.
// dpr = razão de pixels do aparelho. O renderer do xterm desenha cada linha com
// ceil(altura*dpr) pixels do aparelho e a tela tem round(linhas * linha / dpr) px de altura.
// Colunas: a tela tem round(largura * colunas) px; com colunas = floor(caixa / largura) não passa.
// A expressão de altura é a mesma do renderer (sem ida e volta por divisão), então não há ruído.
export function fitTileCells(
  boxW: number, boxH: number, cell: CellPx, dpr = 1,
): { cols: number; rows: number } {
  if (!positive(boxW) || !positive(boxH) || !positive(cell.w) || !positive(cell.h)) {
    return { cols: TILE_FALLBACK_COLS, rows: TILE_FALLBACK_ROWS };
  }
  const ratio = positive(dpr) ? dpr : 1;
  const clampDim = (n: number): number =>
    Math.min(TILE_DIM_MAX, Math.max(TILE_DIM_MIN, Math.floor(n + FLOOR_EPS)));
  const linePx = Math.ceil(cell.h * ratio);
  return {
    cols: clampDim(boxW / cell.w),
    rows: clampDim((boxH * ratio) / linePx),
  };
}

interface Entry {
  task: (done: () => void) => void;
  started: boolean;
}

// Fila com limite de tarefas rodando. Cada tarefa chama done() quando o socket abriu ou falhou.
export class ConnectQueue {
  private readonly limit: number;
  private readonly waitingList: Entry[] = [];
  private runningCount = 0;

  constructor(limit: number) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  push(task: (done: () => void) => void): () => void {
    const entry: Entry = { task, started: false };
    this.waitingList.push(entry);
    this.pump();
    return () => {
      if (entry.started) return;
      const i = this.waitingList.indexOf(entry);
      if (i >= 0) this.waitingList.splice(i, 1);
    };
  }

  get running(): number {
    return this.runningCount;
  }

  get waiting(): number {
    return this.waitingList.length;
  }

  private pump(): void {
    while (this.runningCount < this.limit && this.waitingList.length > 0) {
      const entry = this.waitingList.shift();
      if (!entry) return;
      entry.started = true;
      this.runningCount += 1;
      let finished = false;
      const done = (): void => {
        if (finished) return;
        finished = true;
        this.runningCount -= 1;
        this.pump();
      };
      entry.task(done);
    }
  }
}

// Espera zera só na passagem de parado para ao vivo. Chamar "ao vivo" de novo não mexe.
// Espera zera só na passagem de parado para ao vivo. Sessão que acabou (exit) segue "ao vivo" no
// quadro, então o setLive(true) que a tela manda a cada pintura não zera a espera.
export function attemptAfterLive(attempt: number, wasLive: boolean, nowLive: boolean): number {
  return nowLive && !wasLive ? 0 : attempt;
}
