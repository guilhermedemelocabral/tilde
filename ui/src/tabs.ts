// Faixa de abas no topo: ícone de estado, título da tarefa, máquina em cinza e × (fecha a aba, não encerra a sessão).
// A primeira aba é a Mural (só na web larga): ícone 2×2, sem ×, separada das sessões por .tab-sep.
// Reconcilia os nós in-place (preserva foco e transições CSS) e move um filete indicador ativo (.tab-ink).
import type { Machine, WorkspaceView } from "./api";
import { h } from "./dom";
import { glyph, ICON_CLOSE, ICON_MORE, stateIcon, type SessionState as IconState } from "./icons";
import type { Layout } from "./layout";
import { openSessionMenu, type Actions } from "./session-dialogs";
import { isExternalTab, type Tab, type UIState } from "./state";
import { miniIcon } from "./wall";
import { activeTabKey, findSession, revealScroll, tabInfo, tabsKey, tabsOverflow } from "./view";

// Aba Mural: shown = está na tela; open() a mostra.
export interface WallTab {
  shown: boolean;
  open(): void;
}

let lastKey = "";
let lastActive = "";
let liveViews: WorkspaceView[] = [];
let liveState: UIState | null = null;
let liveActions: Actions | null = null;
let liveWall: WallTab | null = null;
let lastRenderedTabs: Tab[] = [];

function tabDomKey(t: Tab): string {
  return `${t.wsId}/${t.sid}`;
}

function ensureInk(strip: HTMLElement): HTMLElement {
  let ink = strip.querySelector<HTMLElement>(":scope > .tab-ink");
  if (!ink) {
    ink = document.createElement("span");
    ink.className = "tab-ink";
    ink.setAttribute("aria-hidden", "true");
    strip.append(ink);
  }
  return ink;
}

function positionInk(strip: HTMLElement): void {
  const ink = ensureInk(strip);
  const on = strip.querySelector<HTMLElement>(".tab.on");
  if (!on) {
    ink.style.opacity = "0";
    return;
  }
  const stripRect = strip.getBoundingClientRect();
  const box = on.getBoundingClientRect();
  if (box.width <= 0) {
    ink.style.opacity = "0";
    return;
  }
  const x = box.left - stripRect.left + strip.scrollLeft;
  ink.style.opacity = "1";
  ink.style.width = `${Math.max(16, Math.round(box.width - 12))}px`;
  ink.style.transform = `translate3d(${Math.round(x + 6)}px, 0, 0)`;
}

function createWallTabEl(): HTMLElement {
  const el = h(
    "div",
    { cls: "tab tab-wall", attrs: { "data-tab-key": "wall" } },
    h(
      "button",
      {
        cls: "tab-main",
        attrs: { type: "button", title: "Mural (Alt+M)", "aria-current": "false" },
        on: { click: () => liveWall?.open() },
      },
      miniIcon({ id: "", name: "", cols: 2, rows: 2, merges: [] }),
      h("span", { cls: "tab-title", text: "Mural" }),
    ),
  );
  return el;
}

function createSessionTabEl(key: string): HTMLElement {
  const titleEl = h("span", { cls: "tab-title" });
  const machineEl = h("span", { cls: "tab-machine" });
  const mainBtn = h(
    "button",
    {
      cls: "tab-main",
      attrs: { type: "button", "aria-current": "false" },
      on: {
        click: () => {
          const i = Number(el.dataset.tabIndex);
          if (Number.isInteger(i) && liveActions) liveActions.activateTab(i);
        },
        mousedown: (ev: Event) => {
          if ((ev as MouseEvent).button === 1) ev.preventDefault();
        },
        auxclick: (ev: Event) => {
          if ((ev as MouseEvent).button !== 1) return;
          ev.preventDefault();
          const i = Number(el.dataset.tabIndex);
          if (Number.isInteger(i) && liveActions) liveActions.closeTab(i);
        },
      },
    },
    stateIcon("shell"),
    titleEl,
    machineEl,
  );
  const menuBtn = h(
    "button",
    {
      cls: "tab-menu",
      attrs: { type: "button" },
      on: {
        click: () => {
          const i = Number(el.dataset.tabIndex);
          const t = lastRenderedTabs[i];
          if (!t || !liveActions || isExternalTab(t)) return;
          const cur = findSession(liveViews, t);
          if (cur) openSessionMenu(cur.view, cur.index, cur.view.sessions[cur.index], liveActions);
        },
      },
    },
    glyph(ICON_MORE, "tab-ic"),
  );
  const closeBtn = h(
    "button",
    {
      cls: "tab-close",
      attrs: { type: "button" },
      on: {
        click: () => {
          const i = Number(el.dataset.tabIndex);
          if (Number.isInteger(i) && liveActions) liveActions.closeTab(i);
        },
      },
    },
    glyph(ICON_CLOSE, "tab-ic"),
  );
  const el = h("div", { cls: "tab", attrs: { "data-tab-key": key } }, mainBtn, menuBtn, closeBtn);
  el.addEventListener("contextmenu", (e) => {
    const i = Number(el.dataset.tabIndex);
    const t = lastRenderedTabs[i];
    if (!t || !liveActions || isExternalTab(t)) return;
    const cur = findSession(liveViews, t);
    if (!cur) return;
    e.preventDefault();
    openSessionMenu(cur.view, cur.index, cur.view.sessions[cur.index], liveActions);
  });
  return el;
}

function updateSessionTabEl(
  el: HTMLElement,
  t: Tab,
  i: number,
  on: boolean,
  info: { title: string; state: IconState; machine: string },
  ext: boolean,
  hasFound: boolean,
): void {
  el.classList.toggle("on", on);
  el.dataset.tabIndex = String(i);
  if (ext) {
    delete el.dataset.ws;
    delete el.dataset.sid;
  } else {
    el.dataset.ws = t.wsId;
    el.dataset.sid = t.sid;
  }
  const mainBtn = el.querySelector<HTMLButtonElement>(".tab-main");
  if (mainBtn) {
    mainBtn.setAttribute("aria-current", on ? "true" : "false");
    if (el.dataset.iconState !== info.state) {
      el.dataset.iconState = info.state;
      const oldIc = mainBtn.querySelector(".state-icon");
      const nextIc = stateIcon(info.state);
      if (oldIc) oldIc.replaceWith(nextIc);
      else mainBtn.prepend(nextIc);
    }
    const titleEl = mainBtn.querySelector<HTMLElement>(".tab-title");
    if (titleEl) {
      if (titleEl.textContent !== info.title) titleEl.textContent = info.title;
      if (titleEl.title !== info.title) titleEl.title = info.title;
    }
    const machEl = mainBtn.querySelector<HTMLElement>(".tab-machine");
    if (machEl) {
      if (machEl.textContent !== info.machine) machEl.textContent = info.machine;
      machEl.hidden = info.machine === "";
    }
  }
  const menuBtn = el.querySelector<HTMLButtonElement>(".tab-menu");
  if (menuBtn) {
    menuBtn.hidden = !hasFound;
    const label = `Ações da tarefa ${info.title}`;
    if (menuBtn.getAttribute("aria-label") !== label) menuBtn.setAttribute("aria-label", label);
    if (menuBtn.title !== label) menuBtn.title = label;
  }
  const closeBtn = el.querySelector<HTMLButtonElement>(".tab-close");
  if (closeBtn) {
    const label = `Fechar aba ${info.title}`;
    if (closeBtn.getAttribute("aria-label") !== label) closeBtn.setAttribute("aria-label", label);
    if (closeBtn.title !== label) closeBtn.title = label;
  }
}

export function renderTabs(l: Layout, s: UIState, views: WorkspaceView[], a: Actions, wall: WallTab | null = null, machines: Machine[] = []): void {
  liveViews = views;
  liveState = s;
  liveActions = a;
  liveWall = wall;
  lastRenderedTabs = s.tabs;
  const key = tabsKey(s, views, wall ? wall.shown : null, machines);
  if (key === lastKey) return;
  lastKey = key;

  const strip = l.tabStrip;
  const left = strip.scrollLeft;
  const existing = new Map<string, HTMLElement>();
  for (const child of Array.from(strip.children) as HTMLElement[]) {
    const k = child.dataset.tabKey;
    if (k) existing.set(k, child);
  }
  const ink = ensureInk(strip);
  const wanted: HTMLElement[] = [];

  if (wall) {
    let wallEl = existing.get("wall");
    if (!wallEl) wallEl = createWallTabEl();
    wallEl.classList.toggle("on", wall.shown);
    const btn = wallEl.querySelector<HTMLButtonElement>(".tab-main");
    btn?.setAttribute("aria-current", wall.shown ? "true" : "false");
    wanted.push(wallEl);
    if (s.tabs.length > 0) {
      let sep = existing.get("__sep");
      if (!sep) {
        sep = h("span", { cls: "tab-sep", attrs: { "data-tab-key": "__sep", "aria-hidden": "true" } });
      }
      wanted.push(sep);
    }
  }

  s.tabs.forEach((t, i) => {
    const k = tabDomKey(t);
    const info = tabInfo(views, t, machines);
    const on = i === s.active && !wall?.shown;
    const ext = isExternalTab(t);
    const found = ext ? null : findSession(views, t);
    let el = existing.get(k);
    if (!el) el = createSessionTabEl(k);
    updateSessionTabEl(el, t, i, on, info, ext, found !== null);
    wanted.push(el);
  });

  const keep = new Set<Element>([...wanted, ink]);
  for (const child of Array.from(strip.children)) {
    if (!keep.has(child)) child.remove();
  }
  // Insere/reordena só o que mudou de posição, preservando foco e transições CSS.
  wanted.forEach((el, idx) => {
    if (strip.children[idx] !== el) strip.insertBefore(el, strip.children[idx] ?? ink);
  });
  if (strip.lastElementChild !== ink) strip.append(ink);

  const active = activeTabKey(s, views, wall?.shown === true);
  if (active !== lastActive) {
    lastActive = active;
    const on = strip.querySelector<HTMLElement>(".tab.on");
    if (on) {
      const stripRect = strip.getBoundingClientRect();
      const box = on.getBoundingClientRect();
      const at = strip.scrollLeft;
      strip.scrollLeft = revealScroll(at, strip.clientWidth, box.left - stripRect.left + at, box.right - stripRect.left + at);
    }
  } else {
    strip.scrollLeft = left;
  }

  markScrollable(strip);
  watchWidth(strip);
  syncTabStop(strip);
  positionInk(strip);
}

function tabButtons(strip: HTMLElement): HTMLButtonElement[] {
  return [...strip.querySelectorAll<HTMLButtonElement>("button:not(:disabled):not([hidden])")].filter((b) => getComputedStyle(b).display !== "none");
}

// Uma parada de Tab só na faixa de abas; ←/→/Home/End percorrem aba, ⋯ e ×.
function syncTabStop(strip: HTMLElement, pick?: HTMLButtonElement): void {
  const btns = tabButtons(strip);
  if (btns.length === 0) return;
  const activeEl = document.activeElement;
  const stop =
    pick ??
    (activeEl instanceof HTMLButtonElement && btns.includes(activeEl) ? activeEl : null) ??
    strip.querySelector<HTMLButtonElement>(".tab.on .tab-main") ??
    btns[0];
  for (const b of btns) {
    const want = b === stop ? 0 : -1;
    if (b.tabIndex !== want) b.tabIndex = want;
  }
}

// Fade condicional: só esfuma cada borda quando de fato há conteúdo escondido daquele lado.
function markScrollable(strip: HTMLElement): void {
  const over = tabsOverflow(strip.scrollWidth, strip.clientWidth);
  strip.classList.toggle("fade-l", over && strip.scrollLeft > 4);
  strip.classList.toggle("fade-r", over && strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 4);
}

let watched: HTMLElement | null = null;
function watchWidth(strip: HTMLElement): void {
  if (watched === strip) return;
  watched = strip;
  strip.setAttribute("role", "toolbar");
  strip.setAttribute("aria-label", "Abas abertas");
  strip.addEventListener("scroll", () => markScrollable(strip), { passive: true });
  strip.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLButtonElement) syncTabStop(strip, e.target);
  });
  strip.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const btns = tabButtons(strip);
    if (btns.length === 0) return;
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (e.key === "ArrowRight") next = i < 0 ? 0 : (i + 1) % btns.length;
    else if (e.key === "ArrowLeft") next = i <= 0 ? btns.length - 1 : i - 1;
    else if (e.key === "Home") next = 0;
    else next = btns.length - 1;
    e.preventDefault();
    syncTabStop(strip, btns[next]);
    btns[next]?.focus();
  });
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      markScrollable(strip);
      syncTabStop(strip);
      positionInk(strip);
    }).observe(strip);
  }
}

export function getActiveTabSnapshot(): UIState | null {
  return liveState;
}
