import { describe, expect, test } from "vitest";
import {
  applySplitterDelta,
  boundarySegments,
  defaultWeights,
  loadRatios,
  MIN_WEIGHT,
  normalizeWeights,
  ratioKey,
  saveRatios,
  weightsCss,
} from "./wall-split";

class MapStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
}

describe("wall-split", () => {
  test("defaultWeights e weightsCss", () => {
    expect(defaultWeights(3)).toEqual([1, 1, 1]);
    expect(weightsCss([1.25, 0.75])).toBe("1.25fr 0.75fr");
  });

  test("applySplitterDelta preserva soma e respeita piso", () => {
    const w = applySplitterDelta([1, 1], 1, 100, 1000);
    expect(w[0]).toBeCloseTo(1.2, 5);
    expect(w[1]).toBeCloseTo(0.8, 5);

    const clamped = applySplitterDelta([1, 1], 1, -2000, 1000);
    expect(clamped[0]).toBeCloseTo(MIN_WEIGHT, 5);
    expect(clamped[1]).toBeCloseTo(2 - MIN_WEIGHT, 5);

    expect(applySplitterDelta([1, 1], 0, 50, 1000)).toEqual([1, 1]);
    expect(applySplitterDelta([1, 1], 2, 50, 1000)).toEqual([1, 1]);
  });

  test("normalizeWeights cai em padrão quando formato/contagem diverge", () => {
    expect(normalizeWeights([2, 2], 2)).toEqual([1, 1]);
    expect(normalizeWeights([1, 2, 3], 2)).toEqual([1, 1]);
    expect(normalizeWeights([0.1, 1], 2)).toEqual([1, 1]);
  });

  test("boundarySegments evita cruzar quadros mesclados", () => {
    const grid2x2 = [
      { r: 0, c: 0, h: 1, w: 1 },
      { r: 0, c: 1, h: 1, w: 1 },
      { r: 1, c: 0, h: 1, w: 1 },
      { r: 1, c: 1, h: 1, w: 1 },
    ];
    expect(boundarySegments(2, 2, grid2x2)).toEqual([
      { axis: "col", index: 1, start: 0, end: 2 },
      { axis: "row", index: 1, start: 0, end: 2 },
    ]);

    const featured = [
      { r: 0, c: 0, h: 2, w: 2 },
      { r: 0, c: 2, h: 1, w: 1 },
      { r: 1, c: 2, h: 1, w: 1 },
    ];
    expect(boundarySegments(3, 2, featured)).toEqual([
      { axis: "col", index: 2, start: 0, end: 2 },
      { axis: "row", index: 1, start: 2, end: 3 },
    ]);
  });

  test("ratioKey e persistência em Storage", () => {
    const st = new MapStorage();
    const key = ratioKey("af", 2, 2);
    expect(key).toBe("af:2x2");
    saveRatios(st, { [key]: { cols: [1.4, 0.6], rows: [1, 1] } });
    expect(loadRatios(st)).toEqual({ "af:2x2": { cols: [1.4, 0.6], rows: [1, 1] } });
  });
});
