import { afterEach, describe, expect, test } from "vitest";
import { focusKeys, LIST_ID, menuStop, returnTarget, STOP } from "./menu-nav";

// Para onde o foco volta quando o controle que o tinha (o ⋯ de uma linha, a linha) saiu do documento enquanto
// um diálogo estava aberto: a escolha da chave é pura; achar o elemento é do documento.
describe("focusKeys", () => {
  test("o controle e, se ele é o ⋯ ou o + de uma linha, a linha dele (nessa ordem)", () => {
    expect(focusKeys("tm:w1/s1", "t:w1/s1")).toEqual(["tm:w1/s1", "t:w1/s1"]);
  });

  test("a própria linha: uma chave só, sem repetir", () => {
    expect(focusKeys("t:w1/s1", "t:w1/s1")).toEqual(["t:w1/s1"]);
  });

  test("sem chave (botão fora do menu) ou chave vazia: nenhuma", () => {
    expect(focusKeys(undefined, undefined)).toEqual([]);
    expect(focusKeys("", "")).toEqual([]);
    expect(focusKeys(undefined, "t:w1/s1")).toEqual(["t:w1/s1"]);
  });
});

describe("returnTarget", () => {
  const present = (...fks: string[]) => (fk: string): boolean => fks.includes(fk);

  test("a primeira chave que ainda existe", () => {
    expect(returnTarget(["tm:a", "t:a"], present("tm:a", "t:a"))).toEqual({ fk: "tm:a" });
    expect(returnTarget(["tm:a", "t:a"], present("t:a"))).toEqual({ fk: "t:a" });
  });

  test("a linha sumiu (tarefa encerrada com o diálogo aberto): a parada de Tab do menu ocupa o lugar", () => {
    expect(returnTarget(["tm:a", "t:a"], present("t:outra"))).toBe("stop");
  });

  test("não era um controle do menu: nada a fazer", () => {
    expect(returnTarget([], present("t:a"))).toBeNull();
  });
});

// A parada de Tab do menu: sem dizer onde, procura só no #ws-list (antes o foco de volta pedia ao documento
// inteiro, e qualquer treeitem com tabindex 0 de outro lugar servia).
describe("menuStop", () => {
  const row = { id: "linha" } as unknown as HTMLElement;
  const other = { id: "fora" } as unknown as HTMLElement;
  const scope = (found: HTMLElement | null) => ({ querySelector: (s: string) => (s === STOP ? found : null) }) as unknown as ParentNode;

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
  });

  test("com root, procura nele", () => {
    expect(menuStop(scope(row))).toBe(row);
    expect(menuStop(scope(null))).toBeNull();
  });

  test("sem root, a lista do menu (#ws-list), não o documento", () => {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { getElementById: (id: string) => (id === LIST_ID ? scope(row) : null), querySelector: () => other },
    });
    expect(LIST_ID).toBe("ws-list");
    expect(menuStop()).toBe(row);
  });

  test("sem documento ou sem a lista: null", () => {
    expect(menuStop()).toBeNull();
    Object.defineProperty(globalThis, "document", { configurable: true, value: { getElementById: () => null, querySelector: () => other } });
    expect(menuStop()).toBeNull();
  });
});
