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
  sources: HTMLElement[]; // [layout.tabStrip, layout.wsList, wall.gridEl], por delegação
  enabled(): boolean; // mural na tela, sem ampliar, sem editor
  splitMain?: HTMLElement; // #main para arrastar da sidebar e abrir lado a lado (2×1) no Mural
  canSplit?(t: Tab): boolean; // true quando arrastar tarefa da sidebar sobre #main abre split 2×1 no Mural
  onSplit?(t: Tab, side: "left" | "right"): void;
  canReorderTab?(): boolean; // true quando arrastar uma aba sobre outra reordena
  onReorderTab?(from: number, to: number): void;
  kanbanBegin?(t: Tab, x: number, y: number): boolean; // arrasto FLIP ao vivo de um quadro já no Mural
  kanbanMove?(x: number, y: number): void;
  kanbanCommit?(): void;
  kanbanCancel?(): void;
  label(t: Tab): string; // texto do fantasma
  onDrop(t: Tab, tile: number): void;
}

export function wireDrag(opts: DragOpts): void {
  let ghost: HTMLDivElement | null = null;
  let over: HTMLElement | null = null; // quadro com a classe drop-target
  let origin: HTMLElement | null = null; // elemento de origem esmaecido durante o arrasto
  let tabOver: HTMLElement | null = null; // aba alvo de reordenação
  let tabSide: "before" | "after" = "before";
  let splitZone: HTMLDivElement | null = null;
  let kanbanActive = false;
  let lastX = 0;
  let lastY = 0;

  function setOver(el: HTMLElement | null): void {
    if (over === el) return;
    over?.classList.remove("drop-target");
    over = el;
    over?.classList.add("drop-target");
  }

  function clearTabOver(): void {
    tabOver?.classList.remove("tab-drop-before", "tab-drop-after");
    tabOver = null;
  }

  function clearSplit(): void {
    splitZone?.remove();
    splitZone = null;
  }

  function updateSplit(t: Tab, x: number, y: number): void {
    const main = opts.splitMain;
    if (!main || !opts.canSplit?.(t)) {
      clearSplit();
      return;
    }
    const r = main.getBoundingClientRect();
    const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    if (!inside) {
      clearSplit();
      return;
    }
    const side: "left" | "right" = x < r.left + r.width / 2 ? "left" : "right";
    if (!splitZone) {
      splitZone = document.createElement("div");
      splitZone.className = "split-drop-zone";
      const label = document.createElement("span");
      label.className = "split-drop-label";
      label.textContent = "Abrir lado a lado no Mural";
      splitZone.append(label);
      main.append(splitZone);
    }
    splitZone.classList.toggle("right", side === "right");
  }

  function tileAt(x: number, y: number): HTMLElement | null {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tile]") ?? null;
  }

  function tabAt(x: number, y: number): HTMLElement | null {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>(".tab[data-tab-index]") ?? null;
  }

  interface DragData {
    tab: Tab;
    fromTabIndex: number | null;
    fromSidebar: boolean;
    fromTileHead: boolean;
  }

  wireGesture<DragData>(opts.sources, {
    blockTouchScroll: true,
    pick(e) {
      const target = e.target instanceof Element ? e.target : null;
      const src = target?.closest<HTMLElement>("[data-sid]") ?? null;
      if (!target || !src) return null;
      // Alça (.grip) da árvore e botões internos nunca começam arrasto do Mural.
      const excluded = target.closest(".tab-close, .tab-menu, .icon-btn, .row-btn, .grip, .tile-x, .tile-zoom, .tile-more");
      if (excluded && src.contains(excluded)) return null;
      const ws = src.dataset.ws;
      const sid = src.dataset.sid;
      if (!canDragTab(ws, sid)) return null;
      const tab: Tab = { wsId: ws, sid: sid! };
      const tabEl = src.matches(".tab[data-tab-index]") ? src : src.closest<HTMLElement>(".tab[data-tab-index]");
      const fromTabIndex = tabEl ? Number(tabEl.dataset.tabIndex) : null;
      const fromSidebar = src.closest("#ws-list") !== null;
      const fromTileHead = src.matches(".tile-head");
      const muralOn = opts.enabled();
      const reorderOk = fromTabIndex !== null && Number.isInteger(fromTabIndex) && opts.canReorderTab?.() === true;
      const splitOk = fromSidebar && opts.canSplit?.(tab) === true;
      if (!muralOn && !reorderOk && !splitOk) return null;
      lastX = e.clientX;
      lastY = e.clientY;
      return {
        data: { tab, fromTabIndex: Number.isInteger(fromTabIndex) ? fromTabIndex : null, fromSidebar, fromTileHead },
        node: src,
      };
    },
    begin(d) {
      if (opts.enabled() && d.fromTileHead && opts.kanbanBegin?.(d.tab, lastX, lastY)) {
        kanbanActive = true;
        document.body.classList.add("wall-dragging");
        return;
      }
      kanbanActive = false;
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.textContent = opts.label(d.tab);
      ghost.style.top = "0";
      ghost.style.left = "0";
      document.body.append(ghost);
      document.body.classList.add("wall-dragging");
      if (d.fromTileHead) {
        origin = document.querySelector<HTMLElement>(`.tile-head[data-ws="${CSS.escape(d.tab.wsId)}"][data-sid="${CSS.escape(d.tab.sid)}"]`)?.closest<HTMLElement>(".tile") ?? null;
      } else if (d.fromTabIndex !== null) {
        origin = document.querySelector<HTMLElement>(`.tab[data-tab-index="${d.fromTabIndex}"]`);
      } else {
        origin = document.querySelector<HTMLElement>(`.ses-row[data-ws="${CSS.escape(d.tab.wsId)}"][data-sid="${CSS.escape(d.tab.sid)}"]`);
      }
      origin?.classList.add("is-drag-source");
    },
    track(d, x, y) {
      lastX = x;
      lastY = y;
      if (kanbanActive) {
        opts.kanbanMove?.(x, y);
        return;
      }
      if (ghost) {
        ghost.style.transform = `translate3d(${Math.round(x + 12)}px, ${Math.round(y + 12)}px, 0)`;
      }
      // Prioridade 1: reordenar aba sobre outra aba.
      if (d.fromTabIndex !== null && opts.canReorderTab?.()) {
        const hitTab = tabAt(x, y);
        if (hitTab) {
          setOver(null);
          clearSplit();
          const idx = Number(hitTab.dataset.tabIndex);
          if (idx !== d.fromTabIndex) {
            const box = hitTab.getBoundingClientRect();
            const side = x < box.left + box.width / 2 ? "before" : "after";
            if (tabOver !== hitTab || tabSide !== side) {
              clearTabOver();
              tabOver = hitTab;
              tabSide = side;
              hitTab.classList.add(side === "before" ? "tab-drop-before" : "tab-drop-after");
            }
            return;
          }
        }
      }
      clearTabOver();
      // Prioridade 2: arrastar para quadro do Mural quando ativo.
      if (opts.enabled()) {
        clearSplit();
        setOver(tileAt(x, y));
        return;
      }
      setOver(null);
      // Prioridade 3: arrastar tarefa da sidebar sobre o terminal ativo para abrir split 2×1 no Mural.
      if (d.fromSidebar) {
        updateSplit(d.tab, x, y);
      } else {
        clearSplit();
      }
    },
    drop(d, x, y) {
      if (kanbanActive) {
        kanbanActive = false;
        opts.kanbanCommit?.();
        return;
      }
      if (d.fromTabIndex !== null && opts.canReorderTab?.() && opts.onReorderTab) {
        const hitTab = tabAt(x, y);
        if (hitTab) {
          const targetIdx = Number(hitTab.dataset.tabIndex);
          if (Number.isInteger(targetIdx) && targetIdx !== d.fromTabIndex) {
            const box = hitTab.getBoundingClientRect();
            const after = x >= box.left + box.width / 2;
            let to = after ? targetIdx + 1 : targetIdx;
            if (d.fromTabIndex < to) to -= 1;
            if (to !== d.fromTabIndex) opts.onReorderTab(d.fromTabIndex, to);
            return;
          }
        }
      }
      if (opts.enabled()) {
        const idx = tileFromHit(document.elementFromPoint(x, y));
        if (idx !== null) opts.onDrop(d.tab, idx);
        return;
      }
      if (d.fromSidebar && opts.canSplit?.(d.tab) && opts.onSplit && opts.splitMain) {
        const r = opts.splitMain.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          const side: "left" | "right" = x < r.left + r.width / 2 ? "left" : "right";
          opts.onSplit(d.tab, side);
        }
      }
    },
    end(_d, cancelled) {
      if (kanbanActive && cancelled) {
        kanbanActive = false;
        opts.kanbanCancel?.();
      }
      ghost?.remove();
      ghost = null;
      origin?.classList.remove("is-drag-source");
      origin = null;
      setOver(null);
      clearTabOver();
      clearSplit();
      document.body.classList.remove("wall-dragging");
    },
  });
}
