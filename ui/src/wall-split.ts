// Proporções (pesos fr) das colunas e linhas do Mural e cálculo dos segmentos de divisórias arrastáveis.
// Funções puras testadas em node (sem DOM).
import type { WallRect } from "./api";

export const MIN_WEIGHT = 0.35;
export const SPLIT_STEP_FRAC = 0.05;
const RATIOS_KEY = "tilde.wallRatios";

export interface SplitPair {
  cols: number[];
  rows: number[];
}

export type RatioMap = Record<string, SplitPair>;

export interface SashSegment {
  axis: "col" | "row";
  index: number; // fronteira entre faixa (index - 1) e index
  start: number; // índice inicial na faixa perpendicular (linha para col, coluna para row)
  end: number; // índice final exclusivo na faixa perpendicular
}

export function defaultWeights(n: number): number[] {
  return Array.from({ length: Math.max(1, n) }, () => 1);
}

export function normalizeWeights(raw: unknown, count: number): number[] {
  if (!Array.isArray(raw) || raw.length !== count) return defaultWeights(count);
  const nums = raw.map((v) => (typeof v === "number" && Number.isFinite(v) && v >= MIN_WEIGHT ? v : NaN));
  if (nums.some((n) => Number.isNaN(n))) return defaultWeights(count);
  const sum = nums.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return defaultWeights(count);
  const scale = count / sum;
  return nums.map((n) => Math.max(MIN_WEIGHT, n * scale));
}

export function weightsCss(w: readonly number[]): string {
  return w.map((v) => `${Number(v.toFixed(4))}fr`).join(" ");
}

export function applySplitterDelta(
  weights: readonly number[],
  index: number,
  deltaPx: number,
  totalPx: number,
  minWeight = MIN_WEIGHT,
): number[] {
  if (index < 1 || index >= weights.length || !(totalPx > 0)) return [...weights];
  const next = [...weights];
  const sum = next.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return next;
  const pairSum = next[index - 1] + next[index];
  const floor = Math.min(minWeight, pairSum / 2);
  const deltaFr = (deltaPx / totalPx) * sum;
  let left = next[index - 1] + deltaFr;
  if (left < floor) left = floor;
  if (pairSum - left < floor) left = pairSum - floor;
  next[index - 1] = left;
  next[index] = pairSum - left;
  return next;
}

// Segmentos de fronteiras entre colunas/linhas que não atravessam o interior de nenhum quadro mesclado.
export function boundarySegments(cols: number, rows: number, tiles: readonly WallRect[]): SashSegment[] {
  const segs: SashSegment[] = [];
  for (let c = 1; c < cols; c++) {
    let start: number | null = null;
    for (let r = 0; r < rows; r++) {
      const blocked = tiles.some((t) => r >= t.r && r < t.r + t.h && c > t.c && c < t.c + t.w);
      if (!blocked && start === null) start = r;
      else if (blocked && start !== null) {
        segs.push({ axis: "col", index: c, start, end: r });
        start = null;
      }
    }
    if (start !== null) segs.push({ axis: "col", index: c, start, end: rows });
  }
  for (let r = 1; r < rows; r++) {
    let start: number | null = null;
    for (let c = 0; c < cols; c++) {
      const blocked = tiles.some((t) => c >= t.c && c < t.c + t.w && r > t.r && r < t.r + t.h);
      if (!blocked && start === null) start = c;
      else if (blocked && start !== null) {
        segs.push({ axis: "row", index: r, start, end: c });
        start = null;
      }
    }
    if (start !== null) segs.push({ axis: "row", index: r, start, end: cols });
  }
  return segs;
}

export function ratioKey(layoutId: string, cols: number, rows: number): string {
  return `${layoutId}:${cols}x${rows}`;
}

export function loadRatios(storage: Storage): RatioMap {
  try {
    const raw = storage.getItem(RATIOS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return parsed as RatioMap;
  } catch {
    return {};
  }
}

export function saveRatios(storage: Storage, map: RatioMap): void {
  try {
    storage.setItem(RATIOS_KEY, JSON.stringify(map));
  } catch {
    // armazenamento indisponível ou cheio: mantém só em memória
  }
}
