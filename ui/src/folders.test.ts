import { describe, expect, test } from "vitest";
import type { DirListing, Workspace } from "./api";
import { canOpen, childPath, filterDirs, findPinned, hiddenCount, listingNote, markKnown, pinWorkspace, visibleDirs } from "./folders";

const ws = (id: string, alias: string, dir: string): Workspace => ({ id, label: "x", alias, dir, order: 0 });

describe("childPath", () => {
  test("junta pai e nome sem barra dupla", () => {
    expect(childPath("/", "etc")).toBe("/etc");
    expect(childPath("/home/u", "a b")).toBe("/home/u/a b");
  });
});

describe("visibleDirs", () => {
  test("esconde as ocultas quando showHidden é falso, mantendo a ordem", () => {
    expect(visibleDirs([".a", "b", ".c", "d"], false)).toEqual(["b", "d"]);
  });

  test("mostra tudo quando showHidden é verdadeiro", () => {
    expect(visibleDirs([".a", "b"], true)).toEqual([".a", "b"]);
  });
});

describe("hiddenCount", () => {
  test("conta as que começam com ponto", () => {
    expect(hiddenCount([".a", "b", ".c"])).toBe(2);
  });
});

describe("findPinned", () => {
  const list = [ws("w1", "ryzen", "/home/u/app")];

  test("acha a pasta já cravada com o mesmo alias e caminho", () => {
    expect(findPinned(list, "ryzen", "/home/u/app")?.id).toBe("w1");
  });

  test("não acha quando o alias ou o caminho difere", () => {
    expect(findPinned(list, "mini", "/home/u/app")).toBeUndefined();
    expect(findPinned(list, "ryzen", "/home/u")).toBeUndefined();
  });
});

describe("pinWorkspace", () => {
  const make = (calls: { n: number }) => async (input: { alias: string; dir: string }) => {
    calls.n += 1;
    return ws(`w${calls.n}`, input.alias, input.dir);
  };

  test("cria a primeira vez e, depois de criada, reaproveita na tentativa seguinte", async () => {
    const known: Workspace[] = [];
    const calls = { n: 0 };
    const first = await pinWorkspace(known, "ryzen", "/home/u/app", make(calls));
    const second = await pinWorkspace(known, "ryzen", "/home/u/app", make(calls));
    expect(calls.n).toBe(1);
    expect(second.id).toBe(first.id);
    expect(known).toHaveLength(1);
  });

  test("pasta já cravada antes do diálogo abrir é reaproveitada sem criar", async () => {
    const known = [ws("w1", "ryzen", "/home/u/app")];
    const calls = { n: 0 };
    const got = await pinWorkspace(known, "ryzen", "/home/u/app", make(calls));
    expect(calls.n).toBe(0);
    expect(got.id).toBe("w1");
  });

  test("alias ou pasta diferente cria outro workspace", async () => {
    const known = [ws("w1", "ryzen", "/home/u/app")];
    const calls = { n: 0 };
    await pinWorkspace(known, "mini", "/home/u/app", make(calls));
    expect(calls.n).toBe(1);
    expect(known).toHaveLength(2);
  });
});

describe("canOpen", () => {
  const cur: DirListing = { path: "/home/u", parent: "/home", dirs: [], truncated: false };

  test("sem listagem não abre", () => {
    expect(canOpen(null, "/home/u", false)).toBe(false);
  });

  test("com carga em curso não abre", () => {
    expect(canOpen(cur, "/home/u", true)).toBe(false);
  });

  test("caminho digitado diferente da listagem não abre", () => {
    expect(canOpen(cur, "/home/u/outra", false)).toBe(false);
  });

  test("mesmo caminho, com espaços nas pontas, abre", () => {
    expect(canOpen(cur, "  /home/u ", false)).toBe(true);
  });
});

describe("listingNote", () => {
  const L = (dirs: string[], truncated = false): DirListing => ({ path: "/x", parent: "/", dirs, truncated });

  test("pasta sem subpastas", () => {
    expect(listingNote(L([]), false)).toBe("Nenhuma subpasta.");
  });

  test("só ocultas com showHidden falso", () => {
    expect(listingNote(L([".git"]), false)).toBe("Só pastas ocultas aqui. Toque em Mostrar ocultas.");
  });

  test("com showHidden verdadeiro, as ocultas aparecem e não há nota", () => {
    expect(listingNote(L([".git"]), true)).toBe("");
  });

  test("lista truncada informa quantas pastas foram mostradas", () => {
    expect(listingNote(L(["a", "b"], true), false)).toBe("Mostrando as primeiras 2 pastas.");
  });

  test("lista normal não tem nota", () => {
    expect(listingNote(L(["a"]), false)).toBe("");
  });
});

describe("filterDirs", () => {
  test("sem filtro devolve tudo, na mesma ordem", () => {
    expect(filterDirs(["b", "a", "c"], "")).toEqual(["b", "a", "c"]);
    expect(filterDirs(["b", "a"], "   ")).toEqual(["b", "a"]);
  });

  test("casa dentro do nome, sem maiúscula nem acento", () => {
    expect(filterDirs(["Feira Carnes", "carnes", "tmp", "Ação"], "carn")).toEqual(["Feira Carnes", "carnes"]);
    expect(filterDirs(["Ação", "acre"], "acao")).toEqual(["Ação"]);
  });

  test("sem resposta devolve lista vazia", () => {
    expect(filterDirs(["a", "b"], "zzz")).toEqual([]);
  });
});

describe("markKnown", () => {
  const e = (name: string, path: string) => ({ name, path });

  test("marca as pastas cujo caminho absoluto já é projeto naquela máquina", () => {
    const out = markKnown([e("api-loja", "/workspaces/api-loja"), e("novo", "/workspaces/novo")], ["/workspaces/api-loja", "/tmp"]);
    expect(out.map((x) => [x.name, x.known])).toEqual([
      ["api-loja", true],
      ["novo", false],
    ]);
  });

  test("mantém o nome, o caminho e a ordem das entradas", () => {
    const out = markKnown([e("b", "/x/b"), e("a", "/x/a")], ["/x/a"]);
    expect(out).toEqual([
      { name: "b", path: "/x/b", known: false },
      { name: "a", path: "/x/a", known: true },
    ]);
  });

  test("a barra no fim do caminho do projeto não atrapalha", () => {
    expect(markKnown([e("a", "/x/a")], ["/x/a/"])[0].known).toBe(true);
  });

  test("só o caminho inteiro conta: nome igual em outra pasta não marca", () => {
    expect(markKnown([e("api-loja", "/srv/api-loja")], ["/workspaces/api-loja"])[0].known).toBe(false);
  });

  test("a raiz continua sendo a raiz", () => {
    expect(markKnown([e("etc", "/etc")], ["/"])[0].known).toBe(false);
    expect(markKnown([e("x", "/")], ["/"])[0].known).toBe(true);
  });

  test("sem projetos conhecidos, nada é marcado; sem entradas, lista vazia", () => {
    expect(markKnown([e("a", "/a")], []).map((x) => x.known)).toEqual([false]);
    expect(markKnown([], ["/a"])).toEqual([]);
  });

  test("não altera a lista recebida", () => {
    const entries = [e("a", "/a")];
    markKnown(entries, ["/a"]);
    expect(entries).toEqual([{ name: "a", path: "/a" }]);
  });
});

describe("listingNote com filtro", () => {
  const L = (dirs: string[], truncated = false): DirListing => ({ path: "/x", parent: "/", dirs, truncated });

  test("filtro que não casa nenhuma pasta diz qual era o filtro", () => {
    expect(listingNote(L(["a", "b"]), false, "carn")).toBe("Nenhuma pasta com “carn”.");
  });

  test("o filtro aparece sem espaços nas pontas", () => {
    expect(listingNote(L(["a"]), false, "  carn ")).toBe("Nenhuma pasta com “carn”.");
  });

  test("filtro que casa alguma pasta não tem nota", () => {
    expect(listingNote(L(["carnes", "b"]), false, "carn")).toBe("");
  });

  test("pasta vazia e só ocultas vêm antes da nota do filtro", () => {
    expect(listingNote(L([]), false, "carn")).toBe("Nenhuma subpasta.");
    expect(listingNote(L([".git"]), false, "carn")).toBe("Só pastas ocultas aqui. Toque em Mostrar ocultas.");
  });

  test("o filtro só olha as pastas à vista: oculta que casa não conta", () => {
    expect(listingNote(L([".carn", "b"]), false, "carn")).toBe("Nenhuma pasta com “carn”.");
    expect(listingNote(L([".carn", "b"]), true, "carn")).toBe("");
  });

  test("lista truncada com filtro que casa ainda avisa do corte", () => {
    expect(listingNote(L(["carnes", "b"], true), false, "carn")).toBe("Mostrando as primeiras 2 pastas.");
  });
});
