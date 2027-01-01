// Faixa de abas no topo: ícone de estado, título da tarefa, a máquina em cinza e × (fecha a aba, não encerra a sessão).
// A primeira aba é a Mural (só na web larga): ícone 2×2, sem ×.
import type { Machine, WorkspaceView } from "./api";
import { h } from "./dom";
import { glyph, ICON_CLOSE, ICON_MORE, stateIcon } from "./icons";
import type { Layout } from "./layout";
import { openSessionMenu, type Actions } from "./session-dialogs";
import { isExternalTab, type UIState } from "./state";
import { miniIcon } from "./wall";
import { activeTabKey, findSession, revealScroll, tabInfo, tabsKey, tabsOverflow } from "./view";

// Aba Mural: shown = está na tela; open() a mostra.
export interface WallTab {
  shown: boolean;
  open(): void;
}

// Repinta só quando algo visível mudou: repintar a cada poll perderia toques e reiniciaria o pulso.
let lastKey = "";
// Aba que estava na tela na última pintura: a faixa só rola quando ela muda.
let lastActive = "";
// Lista da última pintura, mesmo quando a faixa não foi refeita: o ⋯ lê a tarefa de agora no clique (a posição
// dela na pasta e o comando mudam sem mudar a chave da faixa), como o taskNow do menu.
let liveViews: WorkspaceView[] = [];

export function renderTabs(l: Layout, s: UIState, views: WorkspaceView[], a: Actions, wall: WallTab | null = null, machines: Machine[] = []): void {
  liveViews = views;
  const key = tabsKey(s, views, wall ? wall.shown : null, machines);
  if (key === lastKey) return;
  lastKey = key;
  const tabs: HTMLElement[] = [];
  if (wall) {
    tabs.push(
      h(
        "div",
        { cls: wall.shown ? "tab on" : "tab" },
        h(
          "button",
          {
            cls: "tab-main",
            attrs: { type: "button", title: "Mural (Alt+M)", "aria-current": wall.shown ? "true" : "false" },
            on: { click: () => wall.open() },
          },
          miniIcon({ id: "", name: "", cols: 2, rows: 2, merges: [] }),
          h("span", { cls: "tab-title", text: "Mural" }),
        ),
      ),
    );
  }
  s.tabs.forEach((t, i) => {
    const info = tabInfo(views, t, machines);
    const on = i === s.active && !wall?.shown;
    const ext = isExternalTab(t);
    const found = ext ? null : findSession(views, t);
    tabs.push(
      h(
        "div",
        { cls: on ? "tab on" : "tab", ...(ext ? {} : { attrs: { "data-ws": t.wsId, "data-sid": t.sid } }) },
        h(
          "button",
          {
            cls: "tab-main",
            attrs: { type: "button", "aria-current": on ? "true" : "false" },
            on: { click: () => a.activateTab(i) },
          },
          stateIcon(info.state),
          // A aba corta o título: o nome inteiro tem de estar à mão (e o quadro do mural já traz).
          h("span", { cls: "tab-title", text: info.title, attrs: { title: info.title } }),
          info.machine !== "" ? h("span", { cls: "tab-machine", text: info.machine }) : null,
        ),
        // As ações da tarefa na própria aba: a ação perto do objeto, não a 240 px dele.
        // Abas externas (tmux fora do Tilde) não ganham ações destrutivas (⋯).
        found
          ? h("button", {
              cls: "tab-menu",
              attrs: { type: "button", "aria-label": `Ações da tarefa ${info.title}`, title: `Ações da tarefa ${info.title}` },
              on: {
                click: () => {
                  const cur = findSession(liveViews, t);
                  if (cur) openSessionMenu(cur.view, cur.index, cur.view.sessions[cur.index], a);
                },
              },
            }, glyph(ICON_MORE, "tab-ic"))
          : null,
        h("button", {
          cls: "tab-close",
          attrs: { type: "button", "aria-label": `Fechar aba ${info.title}`, title: `Fechar aba ${info.title}` },
          on: { click: () => a.closeTab(i) },
        }, glyph(ICON_CLOSE, "tab-ic")),
      ),
    );
  });
  const left = l.tabStrip.scrollLeft;
  l.tabStrip.replaceChildren(...tabs);
  // Trocou a aba na tela (ou a lista chegou): a ativa rola para dentro da faixa. Uma repintura qualquer,
  // como o estado de outra aba mudando, deixa a faixa onde a pessoa a pôs.
  const active = activeTabKey(s, views, wall?.shown === true);
  if (active !== lastActive) {
    lastActive = active;
    // Sem scrollIntoView: ele leva o ponto de partida do Tab para a aba ativa, e o primeiro Tab depois de
    // carregar pularia o link "Ir para o conteúdo" e o ☰ (que vêm antes dela).
    const on = l.tabStrip.querySelector<HTMLElement>(".tab.on");
    if (on) {
      const strip = l.tabStrip.getBoundingClientRect();
      const box = on.getBoundingClientRect();
      const at = l.tabStrip.scrollLeft;
      l.tabStrip.scrollLeft = revealScroll(at, l.tabStrip.clientWidth, box.left - strip.left + at, box.right - strip.left + at);
    }
  } else {
    l.tabStrip.scrollLeft = left;
  }
  markScrollable(l.tabStrip);
  watchWidth(l.tabStrip);
  syncTabStop(l.tabStrip);
}

function tabButtons(strip: HTMLElement): HTMLButtonElement[] {
  return [...strip.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter((b) => getComputedStyle(b).display !== "none");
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

// Avisa que a lista continua fora da vista (fade), só quando de fato não cabe tudo.
function markScrollable(strip: HTMLElement): void {
  strip.classList.toggle("is-scrollable", tabsOverflow(strip.scrollWidth, strip.clientWidth));
}

// Redimensionar a janela (ou dobrar e abrir o Fold) muda o que cabe sem repintar as abas: o esfumado se refaz
// pela largura da faixa, não só quando a lista de abas muda.
let watched: HTMLElement | null = null;
function watchWidth(strip: HTMLElement): void {
  if (watched === strip) return;
  watched = strip;
  strip.setAttribute("role", "toolbar");
  strip.setAttribute("aria-label", "Abas abertas");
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
    }).observe(strip);
  }
}
