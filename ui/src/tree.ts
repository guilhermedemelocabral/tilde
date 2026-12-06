// Modelo puro do menu lateral em árvore: máquina > pasta > tarefa. Sem DOM no topo (testes no node).
import type { Machine, WorkspaceView } from "./api";

export interface TreeFolder {
  view: WorkspaceView;
  index: number; // posição da pasta em views
}

export interface TreeMachine {
  alias: string;
  error: string;
  folders: TreeFolder[];
  // Pasta de início (~) com tarefas: não aparece como pasta; as tarefas dela ficam direto na máquina.
  loose: TreeFolder[];
}

// Máquinas na ordem recebida; pastas de cada máquina por workspace.order. Pasta de um alias que não
// está em machines entra numa máquina nova no fim, sem erro.
export function buildTree(machines: Machine[], views: WorkspaceView[]): TreeMachine[] {
  const tree: TreeMachine[] = machines.map((m) => ({ alias: m.alias, error: m.error, folders: [], loose: [] }));
  const byAlias = new Map<string, TreeMachine>(tree.map((m) => [m.alias, m]));
  views.forEach((view, index) => {
    const hidden = hiddenFolder(view);
    if (hidden && view.sessions.length === 0) return;
    let m = byAlias.get(view.workspace.alias);
    if (!m) {
      m = { alias: view.workspace.alias, error: "", folders: [], loose: [] };
      tree.push(m);
      byAlias.set(m.alias, m);
    }
    (hidden ? m.loose : m.folders).push({ view, index });
  });
  for (const m of tree) m.folders.sort((a, b) => a.view.workspace.order - b.view.workspace.order);
  return tree;
}

// Pasta de início (~): o menu mostra só os workspaces de cada máquina, então ela nunca aparece como
// pasta. Se tiver tarefas, elas ficam direto embaixo da máquina (buildTree, loose).
export function hiddenFolder(v: WorkspaceView): boolean {
  return v.workspace.label === "~";
}

// Passo de uma pasta entre as visíveis da máquina (as do menu), convertido para a lista inteira,
// que tem as escondidas. 0: não sai do lugar. Pasta desconhecida: o passo como veio.
export function folderDelta(views: WorkspaceView[], id: string, delta: number): number {
  const me = views.find((v) => v.workspace.id === id);
  if (!me) return delta;
  const all = views
    .filter((v) => v.workspace.alias === me.workspace.alias)
    .sort((a, b) => a.workspace.order - b.workspace.order);
  const shown = all.filter((v) => v === me || !hiddenFolder(v));
  const from = shown.indexOf(me);
  const to = Math.min(shown.length - 1, Math.max(0, from + delta));
  return all.indexOf(shown[to]) - all.indexOf(me);
}

export const machineKey = (alias: string) => `m:${alias}`;
export const folderKey = (wsId: string) => `f:${wsId}`;

const COLLAPSED_KEY = "pier.tree";

// Chaves recolhidas. Armazenamento indisponível ou JSON inválido: conjunto vazio.
export function loadCollapsed(storage: Storage): Set<string> {
  try {
    const raw = storage.getItem(COLLAPSED_KEY);
    if (raw === null) return new Set();
    const v: unknown = JSON.parse(raw);
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

// Sem armazenamento o recolhimento vale só nesta página.
export function saveCollapsed(storage: Storage, s: Set<string>): void {
  try {
    storage.setItem(COLLAPSED_KEY, JSON.stringify([...s]));
  } catch {
    // Armazenamento bloqueado ou cheio: nada a gravar.
  }
}

// Conjunto novo com a chave no estado pedido (closed: recolhida); o original não muda. Parte do conjunto
// gravado agora: outra aba do mesmo navegador pode ter recolhido outra chave depois que esta leu.
export function setCollapsed(s: Set<string>, key: string, closed: boolean): Set<string> {
  const next = new Set(s);
  if (closed) next.add(key);
  else next.delete(key);
  return next;
}

// Quantos pontos médios ficam acima de y: é a posição de inserção no arrastar.
export function dropIndex(midpoints: number[], y: number): number {
  return midpoints.filter((m) => m < y).length;
}

// Passo para mover de `from` até a posição de inserção `insertAt` (0 = não mexe).
export function reorderDelta(from: number, insertAt: number): number {
  return insertAt > from ? insertAt - from - 1 : insertAt - from;
}

// Dica (atributo title) da tarefa: o título inteiro e o agente, sem cortar. Sem título, só o rótulo.
export function taskHint(title: string, label: string): string {
  return title === "" ? label : `${title} · ${label}`;
}

// Posição de soltar dentro da caixa da lista dos irmãos. Fora dela (acima, abaixo, esquerda ou direita):
// null, e soltar ali não faz nada. Dentro: a posição de inserção pelos pontos médios (dropIndex).
export function dropSlot(box: { left: number; right: number; top: number; bottom: number }, x: number, y: number, midpoints: number[]): number | null {
  const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  return inside ? dropIndex(midpoints, y) : null;
}
