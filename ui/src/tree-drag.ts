// Arrastar para reordenar máquinas, pastas e tarefas do menu lateral. Só a alça (.grip) começa o gesto.
// O gesto mora em gesture.ts; aqui ficam só a linha de inserção e a regra de soltar.
// Enquanto uma alça está em gesto (pendente, esperando os 400 ms do toque, ou arrastando), isReordering() é
// true e sidebar.ts não repinta: a alça e a linha arrastada continuam sendo os mesmos elementos até soltar
// ou cancelar. Nada aqui toca em document ou window no topo do módulo.
import { dropSlot, reorderDelta } from "./tree";
import { wireGesture } from "./gesture";

export type TreeLevel = "machine" | "folder" | "task";
export type TreeMove = (level: TreeLevel, key: string, delta: number) => Promise<void>;

// Linha inteira de cada nível (irmãos) e a faixa de cabeçalho onde fica o ponto médio.
const ITEM: Record<TreeLevel, string> = { machine: ".tree-machine", folder: ".tree-folder", task: ".ses-item" };
const ROW: Record<TreeLevel, string> = { machine: ".ws-head", folder: ".tree-folder-head", task: ".ses-row" };

let reordering = false; // arrasto em curso
let gesturePending = false; // alça apertada, gesto ainda não decidido

// true enquanto um gesto de reordenar está em curso (pendente ou arrastando): sidebar.ts adia a repintura.
export function isReordering(): boolean {
  return reordering || gesturePending;
}

// Irmãos reordenáveis do item: mesmo nível, mesmo pai, e com alça (máquina que só vem das pastas não tem).
function siblingsOf(item: HTMLElement, level: TreeLevel): HTMLElement[] {
  const parent = item.parentElement;
  if (!parent) return [];
  return [...parent.children].filter(
    (c): c is HTMLElement =>
      c instanceof HTMLElement && !c.hidden && c.matches(ITEM[level]) && c.querySelector(`:scope > ${ROW[level]} > .grip`) !== null,
  );
}

function rowOf(item: HTMLElement, level: TreeLevel): HTMLElement | null {
  return item.querySelector<HTMLElement>(`:scope > ${ROW[level]}`);
}

interface TreeDrag {
  level: TreeLevel;
  key: string;
  item: HTMLElement;
}

// Onde o item cairia com o ponteiro em (x, y); null se o ponto está fora da lista dos irmãos.
function slotAt(d: TreeDrag, x: number, y: number): { sibs: HTMLElement[]; insertAt: number; delta: number } | null {
  const box = d.item.parentElement?.getBoundingClientRect();
  if (!box) return null;
  const sibs = siblingsOf(d.item, d.level);
  const from = sibs.indexOf(d.item);
  if (from < 0) return null;
  const mids = sibs.map((s) => {
    const r = rowOf(s, d.level)?.getBoundingClientRect();
    return r ? r.top + r.height / 2 : 0;
  });
  const insertAt = dropSlot(box, x, y, mids);
  if (insertAt === null) return null;
  return { sibs, insertAt, delta: reorderDelta(from, insertAt) };
}

// Liga o arrasto numa lista (layout.wsList). move recebe o nível, a chave da alça e o passo.
export function wireTreeDrag(list: HTMLElement, move: TreeMove): void {
  let line: { el: HTMLElement; cls: string } | null = null; // linha de inserção atual

  function setLine(el: HTMLElement | null, cls: string): void {
    if (line && line.el === el && line.cls === cls) return;
    line?.el.classList.remove(line.cls);
    line = el ? { el, cls } : null;
    el?.classList.add(cls);
  }

  wireGesture<TreeDrag>([list], {
    // Sem blockTouchScroll: a alça tem touch-action: none, então o navegador não rola por ela.
    pick(e) {
      const target = e.target instanceof Element ? e.target : null;
      const grip = target?.closest<HTMLElement>(".grip") ?? null;
      if (!grip || !list.contains(grip)) return null;
      const level = grip.dataset.level as TreeLevel | undefined;
      const key = grip.dataset.key;
      if (!level || !ITEM[level] || key === undefined) return null;
      const item = grip.closest<HTMLElement>(ITEM[level]);
      if (!item) return null;
      gesturePending = true;
      return { data: { level, key, item }, node: grip };
    },
    begin(d) {
      d.item.classList.add("tree-dragging");
      document.body.classList.add("tree-reordering");
      reordering = true;
    },
    track(d, x, y) {
      const s = slotAt(d, x, y);
      if (!s || s.delta === 0) setLine(null, "");
      else if (s.insertAt < s.sibs.length) setLine(s.sibs[s.insertAt], "tree-drop-before");
      else setLine(s.sibs[s.sibs.length - 1], "tree-drop-after");
    },
    drop(d, x, y) {
      const s = slotAt(d, x, y);
      if (s && s.delta !== 0) void move(d.level, d.key, s.delta);
    },
    settle() {
      gesturePending = false;
    },
    end(d) {
      d.item.classList.remove("tree-dragging");
      setLine(null, "");
      document.body.classList.remove("tree-reordering");
      reordering = false;
    },
  });
}
