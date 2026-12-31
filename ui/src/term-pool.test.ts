import { describe, expect, test } from "vitest";
import { evictKeys, MAX_WARM_TABS, safeIdFor, tabKey, touchKey } from "./term-pool";

describe("term-pool", () => {
  test("MAX_WARM_TABS é 8 e tabKey usa wsId/sid", () => {
    expect(MAX_WARM_TABS).toBe(8);
    expect(tabKey({ wsId: "w1", sid: "s1" })).toBe("w1/s1");
    expect(tabKey({ wsId: "ext:vps", sid: "main" })).toBe("ext:vps/main");
  });

  test("touchKey move a chave para o fim sem mutar a entrada", () => {
    const src = ["a", "b", "c"];
    expect(touchKey(src, "a")).toEqual(["b", "c", "a"]);
    expect(touchKey(src, "d")).toEqual(["a", "b", "c", "d"]);
    expect(touchKey(src, "c")).toEqual(["a", "b", "c"]);
    expect(src).toEqual(["a", "b", "c"]);
  });

  test("evictKeys devolve as mais antigas para caber em max", () => {
    const lru = ["1", "2", "3", "4", "5"];
    expect(evictKeys(lru, 5)).toEqual([]);
    expect(evictKeys(lru, 8)).toEqual([]);
    expect(evictKeys(lru, 3)).toEqual(["1", "2"]);
  });

  test("evictKeys nunca descarta activeKey mesmo se estiver no começo", () => {
    const lru = ["a", "b", "c", "d"];
    expect(evictKeys(lru, 2, "a")).toEqual(["b", "c"]);
    expect(evictKeys(lru, 1, "a")).toEqual(["b", "c", "d"]);
    expect(evictKeys(lru, 0, "b")).toEqual(["a", "c", "d"]);
  });

  test("safeIdFor sanitiza caracteres e evita colisão", () => {
    const a = safeIdFor("ext:vps/app.api");
    const b = safeIdFor("ext:vps/app-api");
    expect(a).not.toBe(b);
    expect(a).toBe(safeIdFor("ext:vps/app.api"));
    expect(a).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(b).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
});
