// Onde o menu ⋯ abre. A partir de 600 px ele é um popover preso ao botão que o abriu (esta conta); abaixo
// disso é uma folha que sobe de baixo (CSS). Sem DOM: o gatilho chega como o retângulo dele.

import { NARROW_PX } from "./state";

// Folga entre o gatilho e o popover, e entre o popover e a borda da tela.
export const POPOVER_GAP = 6;
export const MENU_MARGIN = 8;

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Placement {
  left: number;
  top: number;
  side: "below" | "above";
}

// O mesmo limite em que o menu lateral deixa de empurrar e passa a cobrir (state.NARROW_PX).
export function usesSheet(viewportWidth: number): boolean {
  return viewportWidth < NARROW_PX;
}

// Forma de um diálogo. "center": formulários e configurações, no meio. "menu": ⋯ e listas de escolha, que
// seguem o gatilho. "ask": pergunta que não se desfaz, no meio com o fundo escurecido no PC (não segue
// ninguém: confirmar tem de ser deliberado). Menu e pergunta sobem de baixo no celular.
export type DialogForm = "center" | "menu" | "ask";
export type Shape = "center" | "pop" | "sheet";

export function dialogShape(form: DialogForm, viewportWidth: number, hasAnchor: boolean): Shape {
  if (form === "center") return "center";
  if (usesSheet(viewportWidth)) return "sheet";
  return form === "menu" && hasAnchor ? "pop" : "center";
}

// O gatilho de um menu. Aberto de dentro de outro menu, vale o gatilho do primeiro (resolved: o botão que
// abriu o menu de fora já saiu da tela com ele). Aberto de dentro de um diálogo que não é menu
// (Configurações), resolved seria o opener desse diálogo (o ⚙), outro lugar da tela: vale o controle
// apertado (pressed) e, sem foco nele, o último botão apertado (recent).
export function menuAnchor<T>(hostIsMenu: boolean, resolved: T | null, pressed: T | null, recent: T | null): T | null {
  return (hostIsMenu ? resolved : pressed) ?? recent;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

// Canto de cima à esquerda do popover. Prefere abaixo do gatilho, alinhado à esquerda dele; sem espaço à
// direita alinha o fim com o fim do gatilho; sem espaço embaixo abre em cima se couber. Nunca sai da tela
// (MENU_MARGIN): maior que a tela, encosta na margem e o CSS rola o que passar.
export function popoverPosition(anchor: Rect, size: { w: number; h: number }, vp: { w: number; h: number }): Placement {
  let left = anchor.left;
  if (left + size.w > vp.w - MENU_MARGIN) left = anchor.right - size.w;
  left = clamp(left, MENU_MARGIN, vp.w - MENU_MARGIN - size.w);

  const below = anchor.bottom + POPOVER_GAP;
  const above = anchor.top - POPOVER_GAP - size.h;
  const fitsBelow = below + size.h <= vp.h - MENU_MARGIN;
  const fitsAbove = above >= MENU_MARGIN;
  const side = fitsBelow || !fitsAbove ? "below" : "above";
  const top = clamp(side === "below" ? below : above, MENU_MARGIN, vp.h - MENU_MARGIN - size.h);
  return { left, top, side };
}
