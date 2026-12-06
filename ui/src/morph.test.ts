import { describe, expect, test } from "vitest";
import { morphChildren, signatureOf, planChildren, type MorphOps, type NodeInfo } from "./morph";

const leaf = (key: string, sig = key): NodeInfo => ({ key, sig, box: false });
const box = (key: string, sig = key): NodeInfo => ({ key, sig, box: true });

describe("planChildren", () => {
  test("tudo igual: guarda todos, nada a tirar", () => {
    const p = planChildren([leaf("a"), leaf("b")], [leaf("a"), leaf("b")]);
    expect(p.steps).toEqual([{ kind: "keep", live: 0 }, { kind: "keep", live: 1 }]);
    expect(p.remove).toEqual([]);
  });

  test("só a linha de assinatura nova é trocada (a chave é a mesma)", () => {
    const p = planChildren([leaf("a", "a1"), leaf("b", "b1"), leaf("c", "c1")], [leaf("a", "a1"), leaf("b", "b2"), leaf("c", "c1")]);
    expect(p.steps).toEqual([{ kind: "keep", live: 0 }, { kind: "swap", live: 1 }, { kind: "keep", live: 2 }]);
  });

  test("linha nova entra, linha que sumiu sai", () => {
    const p = planChildren([leaf("a"), leaf("b")], [leaf("a"), leaf("x")]);
    expect(p.steps).toEqual([{ kind: "keep", live: 0 }, { kind: "add" }]);
    expect(p.remove).toEqual([1]);
  });

  test("ordem trocada: as linhas são as mesmas, só mudam de lugar (sem troca de conteúdo)", () => {
    const p = planChildren([leaf("a"), leaf("b"), leaf("c")], [leaf("c"), leaf("a"), leaf("b")]);
    expect(p.steps).toEqual([{ kind: "keep", live: 2 }, { kind: "keep", live: 0 }, { kind: "keep", live: 1 }]);
    expect(p.remove).toEqual([]);
  });

  test("caixa de assinatura igual: desce para os filhos; assinatura diferente: troca a caixa inteira", () => {
    expect(planChildren([box("p", "ul#g")], [box("p", "ul#g")]).steps).toEqual([{ kind: "descend", live: 0 }]);
    expect(planChildren([box("p", "ul#g")], [box("p", "ul#h")]).steps).toEqual([{ kind: "swap", live: 0 }]);
  });

  test("mesma chave, uma caixa e uma folha: troca", () => {
    expect(planChildren([box("a")], [leaf("a")]).steps).toEqual([{ kind: "swap", live: 0 }]);
    expect(planChildren([leaf("a")], [box("a")]).steps).toEqual([{ kind: "swap", live: 0 }]);
  });

  test("chave repetida casa na ordem: a segunda com a segunda", () => {
    const p = planChildren([leaf("n", "um"), leaf("n", "dois")], [leaf("n", "um"), leaf("n", "dois")]);
    expect(p.steps).toEqual([{ kind: "keep", live: 0 }, { kind: "keep", live: 1 }]);
  });

  test("vazio nos dois lados e de um lado só", () => {
    expect(planChildren([], [])).toEqual({ steps: [], remove: [] });
    expect(planChildren([], [leaf("a")]).steps).toEqual([{ kind: "add" }]);
    expect(planChildren([leaf("a")], []).remove).toEqual([0]);
  });
});

// Árvore de mentira: nós de objeto, para a mesma rotina que mexe no DOM rodar no node.
interface FNode {
  id: number;
  key: string;
  sig: string;
  box: boolean;
  kids: FNode[];
  parent: FNode | null;
}

let seq = 0;
const fleaf = (key: string, sig = key): FNode => ({ id: ++seq, key, sig, box: false, kids: [], parent: null });
const fbox = (key: string, kids: FNode[], sig = key): FNode => {
  const n: FNode = { id: ++seq, key, sig, box: true, kids, parent: null };
  for (const k of kids) k.parent = n;
  return n;
};

function fakeOps() {
  const log: string[] = [];
  const detach = (n: FNode): void => {
    if (n.parent) n.parent.kids = n.parent.kids.filter((k) => k !== n);
    n.parent = null;
  };
  const ops: MorphOps<FNode, FNode> = {
    children: (p) => [...p.kids],
    keyOf: (n) => n.key,
    sigOf: (n) => n.sig,
    isBox: (n) => n.box,
    insertAt(p, n, i) {
      detach(n);
      p.kids.splice(i, 0, n);
      n.parent = p;
      log.push(`insert ${n.key}@${i}`);
    },
    replace(old, next) {
      const p = old.parent as FNode;
      const i = p.kids.indexOf(old);
      detach(next);
      p.kids[i] = next;
      next.parent = p;
      old.parent = null;
      log.push(`replace ${old.key}`);
    },
    remove(n) {
      detach(n);
      log.push(`remove ${n.key}`);
    },
  };
  return { ops, log };
}

// Os nós novos de uma lista, já como filhos de uma raiz que o morph só lê.
const kidsOf = (...ks: FNode[]): FNode[] => fbox("next", ks).kids;
const live = (...ks: FNode[]): FNode => fbox("live", ks);

describe("morphChildren", () => {
  test("igual: nenhuma operação, os mesmos nós de antes", () => {
    const a = fleaf("a");
    const b = fleaf("b");
    const root = live(a, b);
    const { ops, log } = fakeOps();
    morphChildren(ops, root, kidsOf(fleaf("a"), fleaf("b")));
    expect(log).toEqual([]);
    expect(root.kids).toEqual([a, b]);
  });

  test("uma linha mudou: só ela é trocada, as outras seguem os mesmos nós", () => {
    const a = fleaf("a", "a1");
    const b = fleaf("b", "b1");
    const c = fleaf("c", "c1");
    const root = live(a, b, c);
    const nb = fleaf("b", "b2");
    const { ops, log } = fakeOps();
    morphChildren(ops, root, kidsOf(fleaf("a", "a1"), nb, fleaf("c", "c1")));
    expect(log).toEqual(["replace b"]);
    expect(root.kids[0]).toBe(a);
    expect(root.kids[1]).toBe(nb);
    expect(root.kids[2]).toBe(c);
  });

  test("linha nova no meio e linha que sumiu", () => {
    const a = fleaf("a");
    const b = fleaf("b");
    const c = fleaf("c");
    const root = live(a, b, c);
    const x = fleaf("x");
    const { ops, log } = fakeOps();
    morphChildren(ops, root, kidsOf(fleaf("a"), x, fleaf("c")));
    expect(root.kids.map((k) => k.key)).toEqual(["a", "x", "c"]);
    expect(root.kids[0]).toBe(a);
    expect(root.kids[2]).toBe(c);
    expect(root.kids[1]).toBe(x);
    expect(log.sort()).toEqual(["insert x@1", "remove b"]);
  });

  test("reordenar move os nós existentes, sem trocar conteúdo", () => {
    const a = fleaf("a");
    const b = fleaf("b");
    const c = fleaf("c");
    const root = live(a, b, c);
    const { ops, log } = fakeOps();
    morphChildren(ops, root, kidsOf(fleaf("c"), fleaf("a"), fleaf("b")));
    expect(root.kids).toEqual([c, a, b]);
    expect(log.every((l) => l.startsWith("insert"))).toBe(true);
    expect(log).toHaveLength(1); // c sobe para o começo; a e b já estão na ordem depois dele
  });

  test("caixa de assinatura igual: desce e troca só a linha dentro dela", () => {
    const row1 = fleaf("t:1", "um");
    const row2 = fleaf("t:2", "dois");
    const list = fbox("list", [row1, row2], "ul");
    const other = fleaf("o");
    const root = live(list, other);
    const nrow2 = fleaf("t:2", "dois!");
    const { ops, log } = fakeOps();
    morphChildren(ops, root, kidsOf(fbox("list", [fleaf("t:1", "um"), nrow2], "ul"), fleaf("o")));
    expect(log).toEqual(["replace t:2"]);
    expect(root.kids[0]).toBe(list);
    expect(list.kids[0]).toBe(row1);
    expect(list.kids[1]).toBe(nrow2);
  });

  test("caixa de assinatura diferente: a caixa inteira é trocada", () => {
    const list = fbox("list", [fleaf("t:1")], "ul");
    const root = live(list);
    const next = fbox("list", [fleaf("t:1")], "ul[hidden]");
    const { ops, log } = fakeOps();
    morphChildren(ops, root, kidsOf(next));
    expect(log).toEqual(["replace list"]);
    expect(root.kids[0]).toBe(next);
  });

  test("vira lista vazia e volta", () => {
    const root = live(fleaf("a"), fleaf("b"));
    const { ops } = fakeOps();
    morphChildren(ops, root, []);
    expect(root.kids).toEqual([]);
    morphChildren(ops, root, kidsOf(fleaf("z")));
    expect(root.kids.map((k) => k.key)).toEqual(["z"]);
  });

  test("devolve o que fez, para medir", () => {
    const root = live(fleaf("a", "1"), fleaf("b"));
    const { ops } = fakeOps();
    const r = morphChildren(ops, root, kidsOf(fleaf("a", "2"), fleaf("b"), fleaf("c")));
    expect(r).toEqual({ replaced: 1, added: 1, removed: 0, moved: 0 });
  });
});

// A assinatura de uma folha é o HTML dela. O tabindex andante (menu-nav) só muda no nó da tela: fora da conta,
// senão a linha com o cursor pareceria sempre alterada e seria trocada a cada repintura.
describe("signatureOf (assinatura da linha; o normalize de busca é o de menu-model)", () => {
  const row = (tab: string, title: string) => `<div role="treeitem" tabindex="${tab}" data-fk="t:w/s"><span class="ses-title">${title}</span></div>`;

  test("tabindex 0 e -1 dão a mesma assinatura", () => {
    expect(signatureOf(row("0", "Verificar api-loja"))).toBe(signatureOf(row("-1", "Verificar api-loja")));
  });

  test("um texto que se vê mudou: assinatura diferente", () => {
    expect(signatureOf(row("-1", "Verificar api-loja"))).not.toBe(signatureOf(row("-1", "Verificar o api-loja")));
  });

  test("o tabindex de um filho (⋯ fora do Tab) também não conta", () => {
    const a = `<div tabindex="0"><button tabindex="-1">⋯</button></div>`;
    const b = `<div tabindex="-1"><button tabindex="-1">⋯</button></div>`;
    expect(signatureOf(a)).toBe(signatureOf(b));
  });

  test("outro atributo que se vê (aria-current) muda a assinatura", () => {
    expect(signatureOf(`<div tabindex="0" aria-current="true"></div>`)).not.toBe(signatureOf(`<div tabindex="0"></div>`));
  });
});
