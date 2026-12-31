// Arrasto de sessões (menu lateral e faixa de abas) para os quadros do mural.
// O gesto (decisões, toque, Esc, captura) mora em gesture.ts; wireDrag só diz o que mostrar e o que fazer ao soltar.
// Nada aqui toca em document ou window no topo do módulo.
import type { Tab } from "./state";
import { wireGesture } from "./gesture";

export { DRAG_MOUSE_PX, DRAG_TOUCH_HOLD_MS, DRAG_TOUCH_SLOP_PX, dragDecision, startsDrag, type DragDecision } from "./gesture";

// Esc volta do quadro ampliado só com o foco fora do terminal (claude precisa do Esc) e sem diálogo aberto.
export function escLeavesZoom(zoomed: boolean, dialogOpen: boolean, inTerminal: boolean): boolean {
  return zoomed && !dialogOpen && !inTerminal;
}

// Depois de ampliar ou voltar, cliques e duplos cliques de pouco depois são ignorados: o segundo clique
// de um duplo clique cairia no botão que acabou de aparecer no lugar do anterior.
export const CLICK_BLOCK_MS = 500;
export function blockUntil(now: number): number {
  return now + CLICK_BLOCK_MS;
}
// true se o evento é de ponteiro (click, dblclick) e ainda está na janela. Teclado nunca é bloqueado.
export function blocksPointer(type: string, now: number, until: number): boolean {
  return (type === "click" || type === "dblclick") && now < until;
}

// Índice do quadro sob o ponto (o elemento de hit-test, ou null). null se não há quadro.
export function tileFromHit(hit: Element | null): number | null {
  const tile = hit?.closest("[data-tile]") as HTMLElement | null | undefined;
  if (!tile) return null;
  const n = Number(tile.dataset.tile);
  return Number.isInteger(n) ? n : null;
}

// Abas de sessões tmux externas ("ext:<alias>") não podem ir para o Mural.
export function canDragTab(ws: string | undefined, sid: string | undefined): ws is string {
  return !!ws && sid !== undefined && !ws.startsWith("ext:");
}

export interface DragOpts {
  sources: HTMLElement[]; // [layout.tabStrip, layout.wsList], por delegação
  enabled(): boolean; // mural na tela, sem ampliar, sem editor
  label(t: Tab): string; // texto do fantasma
  onDrop(t: Tab, tile: number): void;
}

export function wireDrag(opts: DragOpts): void {
  let ghost: HTMLDivElement | null = null;
  let over: HTMLElement | null = null; // quadro com a classe drop-target

  function setOver(el: HTMLElement | null): void {
    if (over === el) return;
    over?.classList.remove("drop-target");
    over = el;
    over?.classList.add("drop-target");
  }

  function tileAt(x: number, y: number): HTMLElement | null {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tile]") ?? null;
  }

  wireGesture<Tab>(opts.sources, {
    blockTouchScroll: true,
    pick(e) {
      if (!opts.enabled()) return null;
      const target = e.target instanceof Element ? e.target : null;
      const src = target?.closest<HTMLElement>("[data-sid]") ?? null;
      if (!target || !src) return null;
      // Alça (.grip) da árvore nunca começa arrasto do Mural: quem arrasta é tree-drag.ts.
      const excluded = target.closest(".tab-close, .icon-btn, .row-btn, .grip");
      if (excluded && src.contains(excluded)) return null;
      const ws = src.dataset.ws;
      const sid = src.dataset.sid;
      if (!canDragTab(ws, sid)) return null;
      return { data: { wsId: ws, sid: sid! }, node: src };
    },
    begin(t) {
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.textContent = opts.label(t);
      document.body.append(ghost);
      document.body.classList.add("wall-dragging");
    },
    track(_t, x, y) {
      if (ghost) {
        ghost.style.left = `${x + 12}px`;
        ghost.style.top = `${y + 12}px`;
      }
      setOver(tileAt(x, y));
    },
    drop(t, x, y) {
      const idx = tileFromHit(document.elementFromPoint(x, y));
      if (idx !== null) opts.onDrop(t, idx);
    },
    end() {
      ghost?.remove();
      ghost = null;
      setOver(null);
      document.body.classList.remove("wall-dragging");
    },
  });
}
