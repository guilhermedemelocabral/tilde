// Repintura por linha (achado C-P3-11): em vez de trocar a árvore toda a cada mudança (replaceChildren), a lista
// nova é construída fora do documento e comparada com a que está na tela, filho por filho: o que tem a mesma
// chave e a mesma assinatura fica onde está (o mesmo nó, com o foco, o tabindex e a animação dele), o que mudou é
// trocado, o que é novo entra e o que sumiu sai. Uma repintura em que nada mudou não faz nenhuma operação.
//
// Cada nó tem uma CHAVE (quem ele é) e uma ASSINATURA (como ele está). Há dois tipos de nó:
//   - folha: a assinatura é o conteúdo todo; assinatura igual guarda o nó, diferente troca o nó inteiro;
//   - caixa: contêiner de outros nós; a assinatura é só a do próprio nó (classe, papel, id), e os filhos são
//     comparados um a um (descend). Assinatura de caixa diferente troca a caixa inteira.
// A rotina não conhece o DOM: ela fala com MorphOps, e domOps (no fim) é o adaptador do documento. Os testes
// rodam a mesma rotina sobre uma árvore de objetos.

export interface NodeInfo {
  key: string;
  sig: string;
  box: boolean;
}

export type Step = { kind: "keep" | "swap" | "descend"; live: number } | { kind: "add" };

export interface Plan {
  // Um passo para cada nó novo, na ordem dele: qual nó da tela serve (e como), ou "add" se é novo.
  steps: Step[];
  // Índices dos nós da tela que não servem a nenhum nó novo.
  remove: number[];
}

// Casa cada nó novo com um nó da tela de mesma chave (chave repetida casa na ordem). Folha de assinatura igual:
// keep. Caixa de assinatura igual: descend. Tipo diferente (caixa e folha) ou assinatura diferente: swap.
export function planChildren(live: NodeInfo[], next: NodeInfo[]): Plan {
  const byKey = new Map<string, number[]>();
  live.forEach((n, i) => {
    const at = byKey.get(n.key);
    if (at) at.push(i);
    else byKey.set(n.key, [i]);
  });
  const used = new Set<number>();
  const steps = next.map((n): Step => {
    const i = byKey.get(n.key)?.shift();
    if (i === undefined) return { kind: "add" };
    used.add(i);
    const l = live[i];
    if (l.box !== n.box || l.sig !== n.sig) return { kind: "swap", live: i };
    return { kind: n.box ? "descend" : "keep", live: i };
  });
  const remove = live.map((_, i) => i).filter((i) => !used.has(i));
  return { steps, remove };
}

export interface MorphOps<N, P = N> {
  children(parent: P): N[];
  keyOf(n: N): string;
  // Chamada em todo nó novo antes de ele entrar (o adaptador do DOM guarda a assinatura nesse momento, antes de
  // o tabindex andante mexer no nó) e em todo nó da tela.
  sigOf(n: N): string;
  isBox(n: N): boolean;
  // Põe o nó na posição index do pai (move, se ele já for filho dele).
  insertAt(parent: P, n: N, index: number): void;
  replace(old: N, next: N): void;
  remove(n: N): void;
}

export interface MorphStats {
  replaced: number;
  added: number;
  removed: number;
  moved: number;
}

const info = <N, P>(ops: MorphOps<N, P>, n: N): NodeInfo => ({ key: ops.keyOf(n), sig: ops.sigOf(n), box: ops.isBox(n) });

// Faz os filhos de parent ficarem iguais a nextKids, mexendo só no que difere. nextKids são nós soltos (fora do
// documento); os que entram saem de lá. Devolve o que fez.
export function morphChildren<N, P = N>(ops: MorphOps<N, P>, parent: P, nextKids: N[]): MorphStats {
  const stats: MorphStats = { replaced: 0, added: 0, removed: 0, moved: 0 };
  run(ops, parent, nextKids, stats);
  return stats;
}

function run<N, P>(ops: MorphOps<N, P>, parent: P, nextKids: N[], stats: MorphStats): void {
  const liveKids = ops.children(parent);
  const plan = planChildren(liveKids.map((n) => info(ops, n)), nextKids.map((n) => info(ops, n)));

  for (const i of plan.remove) {
    ops.remove(liveKids[i]);
    stats.removed++;
  }

  // Quais nós ficam, na ordem final. Trocar é no lugar; entrar e mover ficam para a passada de posições.
  const result: N[] = [];
  plan.steps.forEach((step, i) => {
    const next = nextKids[i];
    if (step.kind === "add") {
      result.push(next);
      return;
    }
    const live = liveKids[step.live];
    if (step.kind === "swap") {
      ops.replace(live, next);
      stats.replaced++;
      result.push(next);
      return;
    }
    if (step.kind === "descend") run(ops, live as unknown as P, ops.children(next as unknown as P), stats);
    result.push(live);
  });

  // Posições: só mexe onde o nó que está não é o que deve estar.
  const cur = ops.children(parent);
  result.forEach((n, i) => {
    if (cur[i] === n) return;
    const was = cur.indexOf(n);
    ops.insertAt(parent, n, i);
    if (was >= 0) {
      cur.splice(was, 1);
      stats.moved++;
    } else {
      stats.added++;
    }
    cur.splice(i, 0, n);
  });
}

// --- adaptador do documento ---

// Caixa: o nó tem data-box. Chave: data-nk, ou data-fk (a chave de foco da linha), ou a do primeiro descendente
// que tem uma (o <li> que embrulha a linha); sem nenhuma, a tag e a classe (chave repetida casa na ordem).
const BOX = "data-box";

function keyOf(el: HTMLElement): string {
  return el.dataset.nk ?? el.dataset.fk ?? el.querySelector<HTMLElement>("[data-fk]")?.dataset.fk ?? `${el.tagName}.${el.className}`;
}

// O tabindex andante (menu-nav) muda no nó que está na tela e nunca no que se acabou de construir (sempre -1):
// fora da assinatura, senão a linha com o cursor pareceria sempre alterada.
export const signatureOf = (html: string): string => html.replace(/ tabindex="-?\d+"/g, ' tabindex="-1"');

function shallow(el: HTMLElement): string {
  return `${el.tagName}${[...el.attributes].map((a) => ` ${a.name}="${a.value}"`).join("")}`;
}

const sigs = new WeakMap<HTMLElement, string>();

export const domOps: MorphOps<HTMLElement> = {
  children: (p) => Array.from(p.children) as HTMLElement[],
  keyOf,
  sigOf(el) {
    let s = sigs.get(el);
    if (s === undefined) {
      s = el.hasAttribute(BOX) ? signatureOf(shallow(el)) : signatureOf(el.outerHTML);
      sigs.set(el, s);
    }
    return s;
  },
  isBox: (el) => el.hasAttribute(BOX),
  insertAt(p, el, i) {
    p.insertBefore(el, p.children[i] ?? null);
  },
  replace(old, next) {
    old.replaceWith(next);
  },
  remove(el) {
    el.remove();
  },
};

// Marca um nó construído como caixa e dá a chave dele (data-nk).
export function asBox<T extends HTMLElement>(el: T, key: string): T {
  el.setAttribute(BOX, "");
  el.dataset.nk = key;
  return el;
}

// Atalho: a lista nova de um contêiner da tela.
export function morphList(parent: HTMLElement, next: HTMLElement[]): MorphStats {
  return morphChildren(domOps, parent, next);
}
