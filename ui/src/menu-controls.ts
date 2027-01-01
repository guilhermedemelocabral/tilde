// Controles do cabeçalho do menu (busca e modos) e a alça da largura. Os elementos são fixos (layout.ts);
// a lista em si é desenhada por sidebar.ts. Nada aqui toca em document ou window no topo do módulo.
import { h } from "./dom";
import { ICON_CHECK, glyph } from "./icons";
import type { Layout } from "./layout";
import { MENU_W_MAX, MENU_W_MIN, MENU_W_STEP, clampMenuWidth, defaultMenuWidth, loadMenuWidth, loadMode, saveMenuWidth, saveMode, type MenuMode } from "./menu-model";
import { NARROW_PX } from "./state";

const MODE_NAMES: Record<MenuMode, string> = {
  project: "Por projeto",
  machine: "Por máquina",
  recent: "Recentes",
  unread: "Não lidas",
};
const MODE_ORDER: readonly MenuMode[] = ["machine", "project", "recent", "unread"];
// Quanto o ponteiro precisa andar na alça da largura para contar como arrasto (e não como clique).
const RESIZE_SLOP_PX = 3;

export interface MenuHead {
  mode(): MenuMode;
  query(): string;
  openSearch(): void;
}

// Liga a lupa, o campo de busca e o popover dos modos. onChange: o modo ou a busca mudou (repintar).
export function wireMenuHead(l: Layout, storage: Storage, onChange: () => void): MenuHead {
  let mode = loadMode(storage);
  let q = "";

  // --- busca ---
  let searchOpen = false;
  const setSearch = (open: boolean): void => {
    searchOpen = open;
    l.searchRow.classList.toggle("is-open", open);
    l.searchRow.inert = !open;
    l.searchButton.setAttribute("aria-expanded", String(open));
    l.searchButton.classList.toggle("on", open);
  };
  const closeSearch = (): void => {
    const had = q !== "";
    q = "";
    l.searchInput.value = "";
    setSearch(false);
    l.searchButton.focus();
    if (had) onChange();
  };
  l.searchButton.addEventListener("click", () => {
    if (searchOpen) {
      closeSearch();
      return;
    }
    setSearch(true);
    l.searchInput.focus();
  });
  l.searchInput.addEventListener("input", () => {
    q = l.searchInput.value;
    onChange();
  });
  l.searchInput.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    closeSearch();
  });

  // --- modos ---
  const label = (): void => {
    // O modo vem depois de "Tarefas" com um travessão que só o leitor de tela ouve ("Tarefas — Recentes").
    // Sem o separador o título era lido "TarefasRecentes". Por máquina (padrão): vazio, e o CSS esconde o rótulo.
    if (mode === "machine") l.modeLabel.replaceChildren();
    else l.modeLabel.replaceChildren(h("span", { cls: "sr-only", text: " — " }), MODE_NAMES[mode]);
    const modeTitle = `Modo do menu: ${MODE_NAMES[mode]}`;
    l.modeButton.setAttribute("aria-label", modeTitle);
    l.modeButton.title = modeTitle;
    l.modeButton.classList.toggle("on", mode !== "machine");
  };
  const items = (): HTMLButtonElement[] => [...l.modePop.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")];

  const onOutside = (e: PointerEvent): void => {
    const t = e.target instanceof Node ? e.target : null;
    if (t && (l.modePop.contains(t) || l.modeButton.contains(t))) return;
    closeModes(false);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeModes(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let n = i;
    if (e.key === "ArrowDown") n = i < 0 ? 0 : (i + 1) % list.length;
    else if (e.key === "ArrowUp") n = i <= 0 ? list.length - 1 : i - 1;
    else if (e.key === "Home") n = 0;
    else n = list.length - 1;
    e.preventDefault();
    list[n]?.focus();
  };
  // Tab sai do popover: fecha sem roubar o foco.
  const onFocusOut = (e: FocusEvent): void => {
    const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
    if (to && (l.modePop.contains(to) || to === l.modeButton)) return;
    if (to) closeModes(false);
  };

  let modeCloseTimer: ReturnType<typeof setTimeout> | null = null;

  function openModes(): void {
    if (modeCloseTimer !== null) {
      clearTimeout(modeCloseTimer);
      modeCloseTimer = null;
    }
    l.modePop.classList.remove("is-closing");
    l.modePop.replaceChildren(
      ...MODE_ORDER.map((m) =>
        h(
          "button",
          {
            cls: "mode-item",
            attrs: { type: "button", role: "menuitemradio", "aria-checked": String(m === mode) },
            on: {
              click: () => {
                closeModes(true);
                if (m === mode) return;
                mode = m;
                saveMode(storage, m);
                label();
                onChange();
              },
            },
          },
          h("span", { text: MODE_NAMES[m] }),
          m === mode ? glyph(ICON_CHECK, "mode-check") : null,
        ),
      ),
    );
    l.modePop.hidden = false;
    l.modeButton.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onOutside, true);
    l.modePop.addEventListener("keydown", onKey);
    l.modePop.addEventListener("focusout", onFocusOut);
    (items().find((b) => b.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
  }

  function closeModes(refocus: boolean): void {
    if (l.modePop.hidden || l.modePop.classList.contains("is-closing")) return;
    l.modeButton.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutside, true);
    l.modePop.removeEventListener("keydown", onKey);
    l.modePop.removeEventListener("focusout", onFocusOut);
    if (refocus) l.modeButton.focus();
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      l.modePop.hidden = true;
      return;
    }
    l.modePop.classList.add("is-closing");
    modeCloseTimer = setTimeout(() => {
      modeCloseTimer = null;
      l.modePop.classList.remove("is-closing");
      l.modePop.hidden = true;
    }, 150);
  }

  l.modeButton.addEventListener("click", () => {
    if (l.modePop.hidden || l.modePop.classList.contains("is-closing")) openModes();
    else closeModes(true);
  });
  label();

  return {
    mode: () => mode,
    query: () => q,
    openSearch() {
      setSearch(true);
      l.searchInput.focus();
      l.searchInput.select();
    },
  };
}

// Alça na borda direita do menu: arrastar ou ←/→ (16 px), de 240 a 420 px, salvo em tilde.menuWidth.
// Sem largura salva, o padrão segue a tela (320 a partir de 1600 px). Abaixo de 600 px o CSS esconde a
// alça e o menu usa min(320px, 85vw). O Mural e o terminal se recalculam pelos ResizeObserver deles.
export function wireMenuWidth(l: Layout, storage: Storage): void {
  const side = l.sidebar;
  const handle = l.resizeHandle;
  let saved = loadMenuWidth(storage);
  let width = saved ?? defaultMenuWidth(globalThis.innerWidth);

  handle.setAttribute("aria-valuemin", String(MENU_W_MIN));
  handle.setAttribute("aria-valuemax", String(MENU_W_MAX));

  const apply = (w: number): void => {
    width = clampMenuWidth(w);
    side.style.setProperty("--menu-w", `${width}px`);
    handle.setAttribute("aria-valuenow", String(width));
  };
  const commit = (w: number): void => {
    apply(w);
    saved = width;
    saveMenuWidth(storage, width);
  };
  apply(width);

  // Sem largura escolhida, o padrão acompanha a tela.
  globalThis.addEventListener("resize", () => {
    if (saved === null) apply(defaultMenuWidth(globalThis.innerWidth));
  });

  const narrow = (): boolean => globalThis.matchMedia(`(width < ${NARROW_PX}px)`).matches;

  handle.addEventListener("keydown", (e) => {
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = width - MENU_W_STEP;
    else if (e.key === "ArrowRight") next = width + MENU_W_STEP;
    else if (e.key === "Home") next = MENU_W_MIN;
    else if (e.key === "End") next = MENU_W_MAX;
    if (next === null) return;
    e.preventDefault();
    commit(next);
  });

  // Só um movimento de verdade muda a largura: um clique simples na alça (ou um tremor de 1 ou 2 px)
  // não muda nem grava nada. moved fica true na primeira vez que o ponteiro passa de RESIZE_SLOP_PX.
  let drag: { id: number; x0: number; moved: boolean } | null = null;
  const fromPointer = (x: number): number => x - side.getBoundingClientRect().left;
  handle.addEventListener("pointerdown", (e) => {
    if (narrow() || (e.pointerType !== "touch" && e.button !== 0)) return;
    e.preventDefault();
    drag = { id: e.pointerId, x0: e.clientX, moved: false };
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // sem captura: os eventos seguem pela alça
    }
    document.body.classList.add("menu-resizing");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < RESIZE_SLOP_PX) return;
    drag.moved = true;
    apply(fromPointer(e.clientX));
  });
  // keep: soltou o ponteiro. Sem movimento, ou sem keep (cancelado, ou a captura se perdeu), a largura
  // volta à que valia antes e nada é gravado.
  const finish = (e: PointerEvent, keep: boolean): void => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    document.body.classList.remove("menu-resizing");
    if (keep && moved) commit(fromPointer(e.clientX));
    else apply(saved ?? defaultMenuWidth(globalThis.innerWidth));
  };
  handle.addEventListener("pointerup", (e) => finish(e, true));
  handle.addEventListener("pointercancel", (e) => finish(e, false));
  // A captura saiu sem soltar (elemento removido, outra captura, janela perdeu o foco): termina sem gravar.
  // Depois de pointerup ou pointercancel o drag já é null e isto não faz nada.
  handle.addEventListener("lostpointercapture", (e) => finish(e, false));
}
