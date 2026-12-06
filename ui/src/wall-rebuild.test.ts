import { describe, expect, test } from "vitest";
import { structureKey, termKeysWanted, type StructTile } from "./wall-rebuild";
import type { WallRect } from "./api";

const tiles: WallRect[] = [
  { r: 0, c: 0, h: 1, w: 1 },
  { r: 0, c: 1, h: 1, w: 1 },
];
const empty: StructTile = { kind: "empty", tab: null };
const live = (sid: string): StructTile => ({ kind: "live", tab: { wsId: "w1", sid } });

describe("structureKey", () => {
  test("título, estado e mensagem não mudam a estrutura", () => {
    // Desc muda só em title/state/msg: a chave estrutural (kind + slot) continua a mesma.
    const before = [live("s1"), { kind: "empty", tab: null }];
    const after = [live("s1"), { kind: "empty", tab: null }];
    expect(structureKey(2, 1, tiles, after)).toBe(structureKey(2, 1, tiles, before));
  });

  test("troca de sessão num quadro muda a estrutura", () => {
    expect(structureKey(2, 1, tiles, [live("s2"), empty])).not.toBe(structureKey(2, 1, tiles, [live("s1"), empty]));
  });

  test("tipo do quadro mudando (ao vivo para pausado) muda a estrutura", () => {
    const paused: StructTile = { kind: "paused", tab: { wsId: "w1", sid: "s1" } };
    expect(structureKey(2, 1, tiles, [paused, empty])).not.toBe(structureKey(2, 1, tiles, [live("s1"), empty]));
  });

  test("layout diferente muda a estrutura", () => {
    const merged: WallRect[] = [{ r: 0, c: 0, h: 1, w: 2 }];
    expect(structureKey(2, 1, merged, [live("s1")])).not.toBe(structureKey(2, 1, tiles, [live("s1"), empty]));
    expect(structureKey(3, 1, tiles, [live("s1"), empty])).not.toBe(structureKey(2, 1, tiles, [live("s1"), empty]));
  });
});

// Um xterm por quadro ao vivo, só com o Mural na tela: escondido (outra aba), nenhum fica guardado.
describe("termKeysWanted", () => {
  test("com o Mural na tela, um terminal por sessão ao vivo", () => {
    expect([...termKeysWanted(true, ["w1/s1", "w1/s2"])]).toEqual(["w1/s1", "w1/s2"]);
  });

  test("Mural escondido: nenhum terminal fica, nem os que estavam ao vivo", () => {
    expect(termKeysWanted(false, ["w1/s1", "w1/s2"]).size).toBe(0);
  });

  test("sem sessão ao vivo, nenhum", () => {
    expect(termKeysWanted(true, []).size).toBe(0);
  });

  test("chave repetida conta uma vez", () => {
    expect(termKeysWanted(true, ["w1/s1", "w1/s1"]).size).toBe(1);
  });
});
