// Teclado do editor do layout personalizado: o cursor anda pelos quadradinhos, Enter marca o começo da
// seleção, as setas estendem e Enter junta (o que o arrasto faz com o mouse). Sem DOM, testado em node.
import type { Cell } from "./wall-model";

export interface EditorKeys {
  at: Cell; // o cursor; com seleção, é a ponta que as setas movem
  anchor: Cell | null; // o começo da seleção, ou null sem seleção
}

// start: marcou o começo. merge: juntar da âncora até o cursor. pick: Enter na própria âncora (o mesmo que
// um clique: escolhe a junção que está ali). cancel: Esc largou a seleção.
export type EditorAct = "none" | "start" | "merge" | "pick" | "cancel";

export interface EditorStep {
  st: EditorKeys;
  act: EditorAct;
  handled: boolean; // false: a tecla não é do editor (Esc sem seleção fecha o editor, Tab segue)
}

const clamp = (n: number, max: number): number => Math.min(Math.max(0, max - 1), Math.max(0, n));

const same = (a: Cell, b: Cell): boolean => a.r === b.r && a.c === b.c;

// Depois de trocar o tamanho da grade, o cursor e a âncora voltam para dentro dela.
export function clampKeys(st: EditorKeys, cols: number, rows: number): EditorKeys {
  const fix = (c: Cell): Cell => ({ r: clamp(c.r, rows), c: clamp(c.c, cols) });
  return { at: fix(st.at), anchor: st.anchor === null ? null : fix(st.anchor) };
}

const ARROWS: Record<string, Cell> = {
  ArrowUp: { r: -1, c: 0 },
  ArrowDown: { r: 1, c: 0 },
  ArrowLeft: { r: 0, c: -1 },
  ArrowRight: { r: 0, c: 1 },
};

export function editorKey(key: string, st: EditorKeys, cols: number, rows: number): EditorStep {
  const d = ARROWS[key];
  if (d) {
    const at = { r: clamp(st.at.r + d.r, rows), c: clamp(st.at.c + d.c, cols) };
    return { st: { ...st, at }, act: "none", handled: true };
  }
  if (key === "Enter" || key === " ") {
    if (st.anchor === null) return { st: { at: st.at, anchor: st.at }, act: "start", handled: true };
    return { st: { at: st.at, anchor: null }, act: same(st.anchor, st.at) ? "pick" : "merge", handled: true };
  }
  if (key === "Escape" && st.anchor !== null) return { st: { at: st.at, anchor: null }, act: "cancel", handled: true };
  return { st, act: "none", handled: false };
}
