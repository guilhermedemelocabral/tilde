import { describe, expect, test } from "vitest";
import { buildTree, folderDelta, hiddenFolder, dropIndex, folderKey, loadCollapsed, machineKey, reorderDelta, dropSlot, saveCollapsed, setCollapsed, taskHint } from "./tree";
import type { Machine, WorkspaceView } from "./api";

function view(id: string, alias: string, order: number): WorkspaceView {
  return { workspace: { id, label: id, alias, dir: "/x", order }, sessions: [], archived: [], error: "" };
}

const machine = (alias: string, error = ""): Machine => ({ alias, error });

describe("buildTree", () => {
  test("máquinas na ordem recebida, pastas por workspace.order", () => {
    const machines = [machine("ryzen"), machine("mini")];
    const views = [view("w3", "mini", 1), view("w1", "ryzen", 2), view("w2", "ryzen", 0), view("w4", "mini", 0)];
    const tree = buildTree(machines, views);
    expect(tree.map((m) => m.alias)).toEqual(["ryzen", "mini"]);
    expect(tree[0].folders.map((f) => f.view.workspace.id)).toEqual(["w2", "w1"]);
    expect(tree[0].folders.map((f) => f.index)).toEqual([2, 1]);
    expect(tree[1].folders.map((f) => f.view.workspace.id)).toEqual(["w4", "w3"]);
  });

  test("máquina sem pasta aparece com a lista vazia e o erro dela", () => {
    const tree = buildTree([machine("ryzen"), machine("mini", "sem conexão")], [view("w1", "ryzen", 0)]);
    expect(tree).toEqual([
      { alias: "ryzen", error: "", folders: [{ view: view("w1", "ryzen", 0), index: 0 }], loose: [] },
      { alias: "mini", error: "sem conexão", folders: [], loose: [] },
    ]);
  });

  test("pasta de alias desconhecido entra numa máquina nova no fim, sem erro", () => {
    const tree = buildTree([machine("ryzen")], [view("w9", "antigo", 0), view("w1", "ryzen", 0)]);
    expect(tree.map((m) => m.alias)).toEqual(["ryzen", "antigo"]);
    expect(tree[1]).toEqual({ alias: "antigo", error: "", folders: [{ view: view("w9", "antigo", 0), index: 0 }], loose: [] });
  });
});

describe("chaves", () => {
  test("machineKey e folderKey separam os espaços", () => {
    expect(machineKey("ryzen")).toBe("m:ryzen");
    expect(folderKey("w1")).toBe("f:w1");
  });
});

describe("recolhidos", () => {
  test("storage que lança vira conjunto vazio", () => {
    const storage = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    } as unknown as Storage;
    expect(loadCollapsed(storage).size).toBe(0);
    expect(() => saveCollapsed(storage, new Set(["m:ryzen"]))).not.toThrow();
  });

  test("JSON inválido vira conjunto vazio", () => {
    const storage = { getItem: () => "{não é json", setItem: () => {} } as unknown as Storage;
    expect(loadCollapsed(storage).size).toBe(0);
  });

  test("ida e volta com saveCollapsed na chave pier.tree", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v),
    } as unknown as Storage;
    saveCollapsed(storage, new Set(["m:ryzen", "f:w1"]));
    expect(data.has("pier.tree")).toBe(true);
    expect([...loadCollapsed(storage)].sort()).toEqual(["f:w1", "m:ryzen"]);
  });
});

describe("dropIndex", () => {
  test("conta os pontos médios acima de y", () => {
    expect(dropIndex([10, 30, 50], 5)).toBe(0);
    expect(dropIndex([10, 30, 50], 40)).toBe(2);
    expect(dropIndex([10, 30, 50], 99)).toBe(3);
  });
});

describe("reorderDelta", () => {
  test("arrastar para baixo desconta a própria posição", () => {
    expect(reorderDelta(0, 3)).toBe(2);
  });
  test("arrastar para cima", () => {
    expect(reorderDelta(2, 0)).toBe(-2);
  });
  test("soltar no mesmo lugar não mexe", () => {
    expect(reorderDelta(1, 2)).toBe(0);
  });
});

describe("dropSlot", () => {
  const box = { left: 10, right: 200, top: 100, bottom: 300 };
  test("dentro da caixa da lista: posição de inserção pelos pontos médios", () => {
    expect(dropSlot(box, 50, 110, [120, 180, 240])).toBe(0);
    expect(dropSlot(box, 50, 200, [120, 180, 240])).toBe(2);
    expect(dropSlot(box, 200, 300, [120, 180, 240])).toBe(3);
  });
  test("fora da caixa (acima, abaixo, esquerda ou direita): null, soltar ali não faz nada", () => {
    expect(dropSlot(box, 50, 99, [120])).toBeNull();
    expect(dropSlot(box, 50, 301, [120])).toBeNull();
    expect(dropSlot(box, 9, 150, [120])).toBeNull();
    expect(dropSlot(box, 201, 150, [120])).toBeNull();
  });
});

describe("taskHint", () => {
  test("título e agente inteiros, para o hover da tarefa", () => {
    expect(taskHint("Corrige login no deploy", "claude")).toBe("Corrige login no deploy · claude");
  });
  test("sem título, só o rótulo", () => {
    expect(taskHint("", "shell")).toBe("shell");
  });
});

describe("pasta ~ (de início) não aparece como pasta", () => {
  const home = (id: string, alias: string, order: number, extra: Partial<WorkspaceView> = {}): WorkspaceView => ({
    ...view(id, alias, order),
    workspace: { id, label: "~", alias, dir: "/root", order },
    ...extra,
  });
  const task = { id: "00000001", label: "claude", state: "working" } as unknown as WorkspaceView["sessions"][number];

  test("hiddenFolder: a ~ sempre, com ou sem tarefa ou erro; pasta comum nunca", () => {
    expect(hiddenFolder(home("h", "vps", 0))).toBe(true);
    expect(hiddenFolder(home("h", "vps", 0, { sessions: [task] }))).toBe(true);
    expect(hiddenFolder(home("h", "vps", 0, { error: "sem conexão" }))).toBe(true);
    expect(hiddenFolder(view("w1", "vps", 0))).toBe(false); // pasta comum vazia fica
  });

  test("buildTree tira a ~ vazia de todo lugar e mantém o índice das outras", () => {
    const tree = buildTree([machine("vps")], [home("h", "vps", 0), view("w1", "vps", 1)]);
    expect(tree[0].folders.map((f) => [f.view.workspace.id, f.index])).toEqual([["w1", 1]]);
    expect(tree[0].loose).toEqual([]);
  });

  test("buildTree: a ~ com tarefa não vira pasta; as tarefas dela ficam direto na máquina", () => {
    const h = home("h", "vps", 0, { sessions: [task] });
    const tree = buildTree([machine("vps")], [h, view("w1", "vps", 1)]);
    expect(tree[0].folders.map((f) => f.view.workspace.id)).toEqual(["w1"]);
    expect(tree[0].loose).toEqual([{ view: h, index: 0 }]);
  });

  test("buildTree: máquina só com a ~ fica sem pastas", () => {
    const tree = buildTree([machine("vps")], [home("h", "vps", 0)]);
    expect(tree[0]).toEqual({ alias: "vps", error: "", folders: [], loose: [] });
  });

  test("folderDelta converte o passo entre as visíveis para a lista inteira", () => {
    // vps: X, ~ (escondida), A. Visíveis: X, A.
    const views = [view("A", "vps", 2), home("h", "vps", 1), view("X", "vps", 0), view("B", "mini", 0)];
    expect(folderDelta(views, "X", 1)).toBe(2);
    expect(folderDelta(views, "A", -1)).toBe(-2);
    expect(folderDelta(views, "X", -1)).toBe(0); // já é a primeira
    expect(folderDelta(views, "A", 5)).toBe(0); // já é a última
    expect(folderDelta(views, "B", 1)).toBe(0); // sozinha na máquina
    expect(folderDelta(views, "zz", 1)).toBe(1); // desconhecida: como veio
  });

  test("folderDelta: ordem empatada segue a ordem da lista; ~ no começo, no fim e duas ~", () => {
    // Empate: o motor manda na ordem (Order, ID) e a tela não reordena os empatados.
    expect(folderDelta([view("X", "vps", 0), home("h", "vps", 0), view("A", "vps", 0)], "X", 1)).toBe(2);
    // ~ no começo
    const first = [home("h", "vps", 0), view("X", "vps", 1), view("A", "vps", 2)];
    expect(folderDelta(first, "X", -1)).toBe(0);
    expect(folderDelta(first, "A", -1)).toBe(-1);
    // ~ no fim
    expect(folderDelta([view("X", "vps", 0), view("A", "vps", 1), home("h", "vps", 2)], "A", 1)).toBe(0);
    // duas escondidas no meio
    const two = [view("X", "vps", 0), home("h1", "vps", 1), home("h2", "vps", 2), view("A", "vps", 3)];
    expect(folderDelta(two, "X", 1)).toBe(3);
    expect(folderDelta(two, "A", -1)).toBe(-3);
  });

  test("folderDelta sem escondida: igual ao passo", () => {
    const views = [view("X", "vps", 0), view("Y", "vps", 1), view("Z", "vps", 2)];
    expect(folderDelta(views, "X", 2)).toBe(2);
    expect(folderDelta(views, "Z", -1)).toBe(-1);
  });
});

// Duas abas do mesmo navegador gravam pier.tree: abrir ou fechar parte do que está gravado agora, e só a chave
// tocada muda (a outra aba pode ter recolhido outra máquina depois que esta leu).
describe("setCollapsed", () => {
  test("põe só a chave tocada no estado pedido; o resto do conjunto gravado fica", () => {
    const stored = new Set(["m:vps"]);
    expect([...setCollapsed(stored, "f:w1", true)].sort()).toEqual(["f:w1", "m:vps"]);
    expect([...setCollapsed(new Set(["m:vps", "f:w1"]), "f:w1", false)]).toEqual(["m:vps"]);
  });

  test("não alterna: pedir fechado com a chave já fechada mantém fechada", () => {
    expect(setCollapsed(new Set(["m:vps"]), "m:vps", true).has("m:vps")).toBe(true);
    expect(setCollapsed(new Set<string>(), "m:vps", false).size).toBe(0);
  });

  test("não muda o original", () => {
    const stored = new Set(["m:vps"]);
    setCollapsed(stored, "f:w1", true);
    expect([...stored]).toEqual(["m:vps"]);
  });
});
