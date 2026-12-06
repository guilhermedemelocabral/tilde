// Modelo do mural: funções puras sobre WallLayout. Sem DOM e sem xterm, para rodar em node.
// Regras e mensagens espelham motor/internal/store/wall.go (ValidateWallLayout).
import type { WallLayout, WallRect } from "./api";

export interface Cell {
  r: number;
  c: number;
}

export const MAX_SIDE = 8;
export const CUSTOM_MIN_SIDE = 2;
// Preset "Ajustar às tarefas": nem as linhas nem as colunas vêm salvos — a tela resolve os dois a
// partir das sessões nos quadros (wall-fit.fitDims). Vive em presets para o motor aceitar o id.
export const FIT_ID = "af";
// O Ajustar com destaque é o mesmo ajuste com o primeiro quadro em 2×2: a grade continua saindo das
// sessões, o merge vem do preset (bf no motor). Sem ele, ligar o destaque trocava para 4 quadros.
export const FIT_FEATURE_ID = "bf";

// Os dois são "a grade vem das sessões": nem linhas nem colunas são escolha do usuário.
export function isFitId(id: string): boolean {
  return id === FIT_ID || id === FIT_FEATURE_ID;
}
export const FALLBACK_LAYOUT: WallLayout = { id: "a2", name: "2 linhas", cols: 2, rows: 2, merges: [], auto: true };

// O Mural abre no Ajustar quando ainda está no a2 de fábrica e já tem tarefas nos quadros. O motor
// guarda o mesmo "a2" para o padrão e para a escolha "2 linhas", então quem separa os dois é o aparelho:
// decided diz que ele já viu uma escolha (outro layout salvo, um clique, ou a própria troca, que é
// gravada). Depois disso, um "2 linhas" escolhido fica.
export function fitByDefault(layoutId: string, hasTasks: boolean, decided: boolean): boolean {
  return !decided && hasTasks && layoutId === FALLBACK_LAYOUT.id;
}

const nfc = (s: string): string => s.normalize("NFC");

// Inteiro de verdade. NaN, Infinity e 1.5 não passam; o motor nunca recebe esses números
// (JSON manda null para NaN e Infinity, e 1.5 dá erro de decodificação lá).
const isInt = (n: number): boolean => Number.isInteger(n);

/** Mensagem da primeira regra quebrada, ou null se o layout é válido. */
export function layoutError(l: WallLayout): string | null {
  if (!isInt(l.cols) || !isInt(l.rows) || l.cols < 1 || l.cols > MAX_SIDE || l.rows < 1 || l.rows > MAX_SIDE) {
    return nfc(`grade inválida: ${l.cols}×${l.rows} (de 1×1 até ${MAX_SIDE}×${MAX_SIDE})`);
  }
  // owner[r][c] guarda o número (de 1) da junção que cobre a célula; 0 é livre.
  const owner: number[][] = Array.from({ length: l.rows }, () => new Array<number>(l.cols).fill(0));
  for (let k = 0; k < l.merges.length; k++) {
    const m = l.merges[k];
    const i = k + 1;
    // Sem h*w: o produto pode estourar. Só comparações.
    if (!isInt(m.h) || !isInt(m.w) || m.h < 1 || m.w < 1 || (m.h === 1 && m.w === 1)) {
      return nfc(`junção ${i} precisa de pelo menos 2 quadradinhos`);
    }
    // Sem r+h e c+w: a soma pode estourar. Só comparações com rows/cols.
    if (!isInt(m.r) || !isInt(m.c) || m.r < 0 || m.c < 0 || m.h > l.rows - m.r || m.w > l.cols - m.c) {
      return nfc(`junção ${i} sai da grade`);
    }
    for (let r = m.r; r < m.r + m.h; r++) {
      for (let c = m.c; c < m.c + m.w; c++) {
        const j = owner[r][c];
        if (j !== 0) return nfc(`junções ${j} e ${i} se sobrepõem`);
        owner[r][c] = i;
      }
    }
  }
  return null;
}

/** Quadros do layout: junções, e uma célula 1×1 para cada célula livre. Ordem de leitura. */
export function tilesOf(l: WallLayout): WallRect[] {
  const owner: number[][] = Array.from({ length: l.rows }, () => new Array<number>(l.cols).fill(-1));
  l.merges.forEach((m, k) => {
    for (let r = m.r; r < m.r + m.h; r++) for (let c = m.c; c < m.c + m.w; c++) owner[r][c] = k;
  });
  const out: WallRect[] = [];
  for (let r = 0; r < l.rows; r++) {
    for (let c = 0; c < l.cols; c++) {
      const k = owner[r][c];
      if (k === -1) out.push({ r, c, h: 1, w: 1 });
      else if (l.merges[k].r === r && l.merges[k].c === c) out.push({ ...l.merges[k] });
    }
  }
  return out;
}

export function tileCount(l: WallLayout): number {
  return l.cols * l.rows - l.merges.reduce((n, m) => n + m.h * m.w, 0) + l.merges.length;
}

/** Retângulo que cobre as duas células, em qualquer ordem. */
export function rectFrom(a: Cell, b: Cell): WallRect {
  const r = Math.min(a.r, b.r);
  const c = Math.min(a.c, b.c);
  return { r, c, h: Math.abs(a.r - b.r) + 1, w: Math.abs(a.c - b.c) + 1 };
}

/** Inclusivo: encostar nas bordas por dentro conta como contido. */
export function contains(outer: WallRect, inner: WallRect): boolean {
  return (
    outer.r <= inner.r &&
    outer.c <= inner.c &&
    inner.r + inner.h <= outer.r + outer.h &&
    inner.c + inner.w <= outer.c + outer.w
  );
}

/** Estrito: retângulos que só se encostam não se cruzam. */
export function intersects(a: WallRect, b: WallRect): boolean {
  return a.r < b.r + b.h && b.r < a.r + a.h && a.c < b.c + b.w && b.c < a.c + a.w;
}

/** Nova junção a partir de dois cantos. null se 1×1, fora da grade ou se cortaria outra junção. */
export function mergeRect(l: WallLayout, a: Cell, b: Cell): WallLayout | null {
  const rect = rectFrom(a, b);
  if (!isInt(rect.r) || !isInt(rect.c)) return null;
  if (rect.h < 1 || rect.w < 1 || (rect.h === 1 && rect.w === 1)) return null;
  if (rect.r < 0 || rect.c < 0 || rect.h > l.rows - rect.r || rect.w > l.cols - rect.c) return null;
  const kept: WallRect[] = [];
  for (const m of l.merges) {
    if (contains(rect, m)) continue; // absorvida
    if (intersects(rect, m)) return null; // cortaria outra junção
    kept.push(m);
  }
  return { ...l, merges: [...kept, rect] };
}

/** Prévia do arrasto de a até b: o retângulo, se dá para juntar, e o texto que o editor mostra. */
export function dragPreview(l: WallLayout, a: Cell, b: Cell): { rect: WallRect; ok: boolean; text: string } {
  const rect = rectFrom(a, b);
  if (a.r === b.r && a.c === b.c) return { rect, ok: true, text: "" };
  const next = mergeRect(l, a, b);
  if (next === null) return { rect, ok: false, text: "não dá: cruza outra junção" };
  return { rect, ok: true, text: `juntando ${rect.w}×${rect.h}` };
}

/** Tira a junção i (base 0). Índice fora da faixa devolve o próprio l. */
export function splitMerge(l: WallLayout, i: number): WallLayout {
  if (!isInt(i) || i < 0 || i >= l.merges.length) return l;
  return { ...l, merges: l.merges.filter((_, k) => k !== i) };
}

export function clearMerges(l: WallLayout): WallLayout {
  return { ...l, merges: [] };
}

/** Grade base limitada a 2..8 (arredondada se vier fracionária). Tira as junções que não cabem. */
export function resizeBase(l: WallLayout, cols: number, rows: number): WallLayout {
  const side = (n: number): number => (Number.isFinite(n) ? Math.min(MAX_SIDE, Math.max(CUSTOM_MIN_SIDE, Math.round(n))) : CUSTOM_MIN_SIDE);
  const c2 = side(cols);
  const r2 = side(rows);
  const merges = l.merges.filter((m) => m.h <= r2 - m.r && m.w <= c2 - m.c);
  return { ...l, cols: c2, rows: r2, merges };
}

/** Índice da junção que cobre a célula; -1 se nenhuma. */
export function mergeAt(l: WallLayout, cell: Cell): number {
  return l.merges.findIndex(
    (m) => cell.r >= m.r && cell.r < m.r + m.h && cell.c >= m.c && cell.c < m.c + m.w,
  );
}

/** Célula sob um ponto da tela, com a grade limitada a 0..cols-1 e 0..rows-1. */
export function cellFromPoint(
  x: number,
  y: number,
  box: { left: number; top: number; width: number; height: number },
  cols: number,
  rows: number,
): Cell {
  if (box.width <= 0 || box.height <= 0) return { r: 0, c: 0 };
  const idx = (v: number, n: number): number => {
    if (!Number.isFinite(v)) return 0;
    return Math.min(n - 1, Math.max(0, v));
  };
  return {
    r: idx(Math.floor(((y - box.top) / box.height) * rows), rows),
    c: idx(Math.floor(((x - box.left) / box.width) * cols), cols),
  };
}

/** Valor de grid-area em CSS (linhas e colunas começam em 1). */
export function gridArea(t: WallRect): string {
  return `${t.r + 1} / ${t.c + 1} / ${t.r + t.h + 1} / ${t.c + t.w + 1}`;
}

/** Procura em presets e depois em layouts. Não achado ou inválido: a2 dos presets, ou o fallback. */
export function resolveLayout(presets: WallLayout[], layouts: WallLayout[], id: string): WallLayout {
  const found = presets.find((p) => p.id === id) ?? layouts.find((l) => l.id === id);
  if (found && layoutError(found) === null) return found;
  return presets.find((p) => p.id === FALLBACK_LAYOUT.id) ?? FALLBACK_LAYOUT;
}

// --- grade automática (presets com auto: a tela escolhe as colunas) ---

/** O destaque (2×2 no canto) cabe: 2+ colunas, 2+ linhas e sobra quadro além dele. */
export function canFeature(cols: number, rows: number): boolean {
  return cols >= 2 && rows >= 2 && cols * rows > 4;
}

/** Grade concreta de um automático: cols×rows, com o destaque se o preset tem e se ele cabe. */
export function autoLayout(l: WallLayout, cols: number, rows: number): WallLayout {
  const feature = l.merges.length > 0 && canFeature(cols, rows);
  return { ...l, cols, rows, merges: feature ? [{ r: 0, c: 0, h: 2, w: 2 }] : [] };
}

/** Id do automático de `rows` linhas, com ou sem destaque; null se os presets não têm. O Ajustar (af, bf) é
 *  auto de 2 linhas também, mas não é uma densidade: fica de fora, e a ordem dos presets não decide. */
export function autoId(presets: WallLayout[], rows: number, feature: boolean): string | null {
  return presets.find((p) => p.auto === true && !isFitId(p.id) && p.rows === rows && p.merges.length > 0 === feature)?.id ?? null;
}

export interface DensityItem {
  rows: number;
  target: string; // id que o clique grava (com o destaque, se ele está ligado no salvo)
  shown: WallLayout; // a grade desta tela para esse id: ícone e contagem do botão
  pressed: boolean;
}

export interface AutoBar {
  densities: DensityItem[];
  // null: os presets não têm destaque. target null: o botão fica desligado.
  feature: { on: boolean; target: string | null } | null;
}

/** Barra dos automáticos. A escolha vem do layout salvo (stored) e o desenho, da grade dele nesta
 * tela (concreteOf). Assim um clique numa tela menor não troca sem querer as linhas ou o destaque
 * que valem nos outros aparelhos. Densidade cujas linhas não cabem aqui fica de fora. */
export function autoBar(presets: WallLayout[], stored: WallLayout, concreteOf: (l: WallLayout) => WallLayout): AutoBar {
  const storedAuto = stored.auto === true;
  // No Ajustar (af e bf) não há linhas a escolher: a grade vem das sessões, e nenhuma densidade
  // fica pressionada.
  const fitting = storedAuto && isFitId(stored.id);
  const featureOn = storedAuto && stored.merges.length > 0;
  const densities: DensityItem[] = [];
  const plain = presets
    .filter((p) => p.auto === true && p.merges.length === 0 && !isFitId(p.id))
    .sort((a, b) => a.rows - b.rows);
  for (const p of plain) {
    if (concreteOf(p).rows !== p.rows) continue;
    const target = (featureOn ? autoId(presets, p.rows, true) : null) ?? p.id;
    const tp = presets.find((x) => x.id === target) ?? p;
    densities.push({ rows: p.rows, target, shown: concreteOf(tp), pressed: storedAuto && !fitting && stored.rows === p.rows });
  }
  if (!presets.some((p) => p.auto === true && p.merges.length > 0)) return { densities, feature: null };
  let target: string | null = null;
  if (fitting) {
    // No Ajustar o destaque é o primo com merge: af ↔ bf. Ligar pede grade que o comporte.
    if (featureOn) target = FIT_ID;
    else {
      const c = concreteOf(stored);
      if (canFeature(c.cols, c.rows)) target = FIT_FEATURE_ID;
    }
  } else if (featureOn) {
    target = autoId(presets, stored.rows, false); // desligar vale sempre
  } else if (storedAuto) {
    const c = concreteOf(stored);
    if (canFeature(c.cols, c.rows)) target = autoId(presets, stored.rows, true);
  }
  return { densities, feature: { on: featureOn, target } };
}

/** Por que o botão Destaque está desligado, para o title dele. "" quando o botão está ligado, pode ligar ou
 * não existe (presets sem destaque). Segue as mesmas regras de autoBar. */
export function featureOffReason(presets: WallLayout[], stored: WallLayout, concreteOf: (l: WallLayout) => WallLayout): string {
  const f = autoBar(presets, stored, concreteOf).feature;
  if (f === null || f.on || f.target !== null) return "";
  if (stored.auto !== true) return "Destaque só vale nos layouts automáticos. Escolha Ajustar ou um número de linhas.";
  const c = concreteOf(stored);
  if (c.cols < 2) return `Destaque precisa de 2 colunas ou mais; esta tela tem ${c.cols}.`;
  if (c.rows < 2) return `Destaque precisa de 2 linhas ou mais; esta tela tem ${c.rows}.`;
  if (!canFeature(c.cols, c.rows)) return `Destaque precisa de mais de 4 quadradinhos na grade; esta tela tem ${c.cols}×${c.rows}.`;
  return "Este motor não tem Destaque para essa densidade.";
}

// --- textos da barra e dos quadros ---

const quadros = (n: number): string => `${n} ${n === 1 ? "quadro" : "quadros"}`;

// Nome e title do botão Ajustar: quantos quadros a grade tem agora e quantas tarefas estão neles.
// Só um dois-pontos (o do rótulo): "N quadros, M em uso".
export function fitButtonText(featureOn: boolean, n: number, used: number): string {
  const head = `Ajustar às tarefas${featureOn ? " com destaque" : ""}: ${quadros(n)}`;
  return used === n ? `${head} para ${used} ${used === 1 ? "tarefa" : "tarefas"}` : `${head}, ${used} em uso`;
}

// Nome e title de um botão de linhas: o botão mostra só o número; o quanto de quadros ele dá nesta tela fica
// aqui (e na nota da barra), não escrito em cima do botão.
export function densityText(rows: number, n: number): string {
  return `${rows} ${rows === 1 ? "linha" : "linhas"}: ${quadros(n)}`;
}

// Avisos dentro do quadro. O Mural não é só arrastar: clique no quadro ou "Pôr no Mural…" no ⋯ da tarefa fazem o mesmo.
export const EMPTY_TILE_MSG = "Quadro vazio. Clique para escolher uma tarefa, use ⋯ › Pôr no Mural ou arraste do menu.";
export const GONE_TILE_MSG = "Tarefa indisponível.";
