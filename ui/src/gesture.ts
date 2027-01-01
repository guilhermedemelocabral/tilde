// Gesto de arrastar com o ponteiro, comum ao Mural (wall-input.ts) e à árvore (tree-drag.ts).
// Dono do estado pendente, do temporizador de toque, da captura do ponteiro, do Esc, do pointercancel,
// do fim sem pointerup (lostpointercapture, botão solto) e do clique engolido depois de soltar.
// Quem usa diz o que pegar (pick), o que mostrar (begin/track/end) e o que fazer ao soltar (drop).
// As decisões são funções puras (testadas em node). Nada aqui toca em document ou window no topo do módulo.

export type DragDecision = "wait" | "drag" | "cancel";
export const DRAG_MOUSE_PX = 6;
export const DRAG_TOUCH_HOLD_MS = 400;
export const DRAG_TOUCH_SLOP_PX = 10;

// mouse/pen: dist >= 6 -> "drag", senão "wait".
// touch: elapsed < 400 && dist >= 10 -> "cancel" (é rolagem); elapsed >= 400 -> "drag"; senão "wait".
export function dragDecision(pointerType: string, elapsedMs: number, distPx: number): DragDecision {
  if (pointerType === "touch") {
    if (elapsedMs < DRAG_TOUCH_HOLD_MS && distPx >= DRAG_TOUCH_SLOP_PX) return "cancel";
    if (elapsedMs >= DRAG_TOUCH_HOLD_MS) return "drag";
    return "wait";
  }
  return distPx >= DRAG_MOUSE_PX ? "drag" : "wait";
}

// Só botão principal do mouse (ou qualquer toque) começa um gesto.
export function startsDrag(button: number, pointerType: string): boolean {
  return pointerType === "touch" || button === 0;
}

export interface GestureHooks<P> {
  // Ponteiro desceu: devolve o dado do arrasto e o elemento que captura o ponteiro, ou null (não é arrasto).
  pick(e: PointerEvent): { data: P; node: HTMLElement } | null;
  begin(data: P): void; // arrasto começou (mouse ao mover, toque depois de segurar)
  track(data: P, x: number, y: number): void; // a cada movimento durante o arrasto
  drop(data: P, x: number, y: number): void; // soltou com o arrasto em curso; chamado depois de end
  end(data: P, cancelled?: boolean): void; // arrasto acabou (soltou ou cancelou): limpar o visual
  settle?(): void; // o gesto acabou, arrastou ou não (pendente desfeito, soltou, cancelou): quem guardou estado pendente solta aqui
  blockTouchScroll?: boolean; // toque: segura a rolagem nativa do elemento enquanto arrasta
}

interface Pending<P> {
  data: P;
  node: HTMLElement;
  pointerId: number;
  pointerType: string;
  sx: number;
  sy: number;
  x: number;
  y: number;
  at: number;
}

export function wireGesture<P>(sources: HTMLElement[], hooks: GestureHooks<P>): void {
  let pending: Pending<P> | null = null;
  let dragging = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let touchNode: HTMLElement | null = null; // onde o touchmove não passivo está ligado
  let swallow = false; // engole o próximo click (fim de um arrasto não dispara o clique embaixo)

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function onTouchMove(e: TouchEvent): void {
    if (dragging) e.preventDefault();
  }

  function listen(): void {
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("lostpointercapture", onLost);
    // Pressão longa no toque: o menu do Android não pode interromper a espera de 400 ms nem o arrasto.
    window.addEventListener("contextmenu", onContext);
  }

  function unlisten(): void {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("lostpointercapture", onLost);
    window.removeEventListener("contextmenu", onContext);
  }

  // Esquece o gesto pendente (sem arrasto em curso).
  function forget(): void {
    const had = pending !== null;
    clearTimer();
    pending = null;
    unlisten();
    if (had) hooks.settle?.();
  }

  // Termina o gesto sem decidir nada: solta captura e toque, chama end se havia arrasto.
  function stop(cancelled = true): void {
    const p = pending;
    if (p && dragging) {
      try {
        p.node.releasePointerCapture(p.pointerId);
      } catch {
        // o ponteiro já foi solto
      }
      touchNode?.removeEventListener("touchmove", onTouchMove);
      touchNode = null;
      dragging = false;
      hooks.end(p.data, cancelled);
    }
    forget();
  }

  function beginDrag(): void {
    const p = pending;
    if (!p || dragging) return;
    dragging = true;
    clearTimer();
    try {
      p.node.setPointerCapture(p.pointerId);
    } catch {
      // sem captura: o arrasto segue pelos ouvintes da janela
    }
    hooks.begin(p.data);
    if (p.pointerType === "touch" && hooks.blockTouchScroll) {
      touchNode = p.node;
      p.node.addEventListener("touchmove", onTouchMove, { passive: false });
    }
    hooks.track(p.data, p.x, p.y);
  }

  function onDown(e: PointerEvent): void {
    if (pending || !startsDrag(e.button, e.pointerType)) return;
    const picked = hooks.pick(e);
    if (!picked) return;
    pending = {
      data: picked.data,
      node: picked.node,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      sx: e.clientX,
      sy: e.clientY,
      x: e.clientX,
      y: e.clientY,
      at: Date.now(),
    };
    listen();
    if (e.pointerType === "touch") {
      timer = setTimeout(() => {
        timer = null;
        beginDrag();
      }, DRAG_TOUCH_HOLD_MS);
    }
  }

  function onMove(e: PointerEvent): void {
    const p = pending;
    if (!p || e.pointerId !== p.pointerId) return;
    // Botão solto sem pointerup visto (Alt+Tab, janela trocada): o gesto acaba, sem soltar.
    if (p.pointerType !== "touch" && e.buttons === 0) {
      stop();
      return;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (dragging) {
      hooks.track(p.data, p.x, p.y);
      return;
    }
    const dist = Math.hypot(p.x - p.sx, p.y - p.sy);
    const d = dragDecision(p.pointerType, Date.now() - p.at, dist);
    if (d === "cancel") forget();
    else if (d === "drag") beginDrag();
  }

  function onUp(e: PointerEvent): void {
    const p = pending;
    if (!p || e.pointerId !== p.pointerId) return;
    if (!dragging) {
      forget();
      return;
    }
    swallow = true;
    setTimeout(() => {
      swallow = false;
    }, 0);
    stop(false);
    hooks.drop(p.data, e.clientX, e.clientY);
  }

  function onContext(e: Event): void {
    e.preventDefault();
  }

  function onCancel(e: PointerEvent): void {
    if (pending && e.pointerId === pending.pointerId) stop();
  }

  // A captura caiu no elemento que capturamos com o arrasto em curso (sem pointerup): cancela.
  // Só o alvo conta: a captura implícita do toque passa do filho para o elemento e dispara lostpointercapture
  // no filho; um nó tirado da tela dispara no document. Os dois são ignorados (o arrasto segue).
  function onLost(e: PointerEvent): void {
    if (pending && dragging && e.pointerId === pending.pointerId && e.target === pending.node) stop();
  }

  // Esc no meio do arrasto: cancela sem soltar.
  function onKey(e: KeyboardEvent): void {
    if (e.key !== "Escape" || !dragging) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  }

  for (const s of sources) s.addEventListener("pointerdown", onDown);
  window.addEventListener("keydown", onKey, true);
  document.addEventListener(
    "click",
    (e) => {
      if (!swallow) return;
      swallow = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}
