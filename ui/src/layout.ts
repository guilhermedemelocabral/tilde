// Monta a estrutura da tela: barra superior, menu lateral, área principal e barra de teclas.
import { bindError } from "./dom";
import { ICON_CLOSE, ICON_GEAR, ICON_GROUP, ICON_HELP, ICON_MENU, ICON_PLUS, ICON_SEARCH } from "./icons";
import { waitBadge, waitText } from "./menu-model";
import { findByFk, focusKeysOf, LIST_ID, menuStop, returnTarget } from "./menu-nav";
import { EMPTY_HINT } from "./term-keys";
import { resolveOpener } from "./opener";
import { dialogShape, menuAnchor, popoverPosition, type DialogForm, type Rect, type Shape } from "./popover";
import type { UIState } from "./state";

// Pontos de montagem usados pelas próximas tarefas.
export interface Layout {
  root: HTMLElement; // .app, o contêiner de tudo (data-keys: modo da barra de teclas)
  tabStrip: HTMLElement; // #tab-strip, abas na barra superior
  menuButton: HTMLButtonElement; // #menu-btn, ☰
  menuBadge: HTMLElement; // #menu-badge, o número de tarefas esperando você no canto do ☰
  quickSwitchButton: HTMLButtonElement; // #quick-switch-btn, gatilho visível de Alt+K
  newSessionButton: HTMLButtonElement; // #new-session-btn, + da barra superior (Nova tarefa)
  sidebar: HTMLElement; // #sidebar
  modeLabel: HTMLElement; // #menu-mode-label, o modo ao lado de "Tarefas" (vazio em Por máquina)
  searchButton: HTMLButtonElement; // #menu-search-btn, lupa do cabeçalho do menu
  modeButton: HTMLButtonElement; // #menu-mode-btn, filtro (modos do menu)
  modePop: HTMLElement; // #menu-modes, popover com os 4 modos
  searchRow: HTMLElement; // #menu-search-row, linha do campo de busca
  searchInput: HTMLInputElement; // #menu-search
  wsList: HTMLElement; // #ws-list, lista de projetos e tarefas
  sideFoot: HTMLElement; // #side-foot, arquivadas e encerrar a aba ativa
  menuCloseButton: HTMLButtonElement; // #menu-close-btn, × para fechar a gaveta em telas estreitas
  addProjectButton: HTMLButtonElement; // #add-project-btn, "Adicionar projeto…" no rodapé
  shortcutsButton: HTMLButtonElement; // #shortcuts-btn, ? dos atalhos de teclado
  settingsButton: HTMLButtonElement; // #settings-btn, engrenagem do rodapé
  resizeHandle: HTMLElement; // #menu-resize, alça da largura na borda direita do menu
  backdrop: HTMLElement; // #backdrop, fundo escurecido em telas estreitas
  main: HTMLElement; // #main, área principal (montagem do terminal)
  emptyState: HTMLElement; // #empty
  emptyTitle: HTMLElement; // #empty-title
  emptyBody: HTMLElement; // #empty-body
  emptyActions: HTMLElement; // #empty-actions, atalhos diretos na tela sem aba
  keybar: HTMLElement; // #keybar, barra de teclas embaixo
  skipLink: HTMLAnchorElement; // .skip-link, "Ir para o conteúdo": a primeira parada de Tab
  menuAlert: HTMLElement; // #menu-alert, região viva (alert) que anuncia máquina fora do ar
}

export function mountLayout(root: HTMLElement): Layout {
  root.innerHTML = `
    <div class="app">
      <a class="skip-link" href="#main">Ir para o conteúdo</a>
      <div class="sr-only" id="menu-alert" role="alert"></div>
      <header class="topbar">
        <h1 class="sr-only">Tilde</h1>
        <button type="button" class="icon-btn" id="menu-btn" aria-label="Menu" title="Menu" aria-expanded="true" aria-controls="sidebar">${ICON_MENU}<span class="wait-badge menu-badge" id="menu-badge" aria-hidden="true" hidden></span></button>
        <div class="tabs" id="tab-strip"></div>
        <button type="button" class="icon-btn top-qs-btn" id="quick-switch-btn" aria-label="Troca rápida (Alt+K)" title="Troca rápida (Alt+K)">${ICON_SEARCH}<kbd class="top-kbd" aria-hidden="true">Alt+K</kbd></button>
        <button type="button" class="icon-btn" id="new-session-btn" aria-label="Nova tarefa" title="Nova tarefa (Alt+N)">${ICON_PLUS}</button>
      </header>
      <div class="body">
        <aside class="sidebar" id="sidebar" aria-label="Tarefas">
          <div class="side-head">
            <h2 class="side-title"><span class="brand-mark" aria-hidden="true">~</span>Tarefas<span class="side-mode" id="menu-mode-label"></span></h2>
            <span class="side-actions">
              <button type="button" class="head-btn" id="menu-search-btn" aria-label="Buscar" title="Buscar (Alt+/)" aria-expanded="false" aria-controls="menu-search-row">${ICON_SEARCH}</button>
              <button type="button" class="head-btn" id="menu-mode-btn" aria-label="Modo do menu" title="Modo do menu" aria-haspopup="menu" aria-expanded="false" aria-controls="menu-modes">${ICON_GROUP}</button>
              <button type="button" class="head-btn menu-close-btn" id="menu-close-btn" aria-label="Fechar menu" title="Fechar menu">${ICON_CLOSE}</button>
            </span>
            <div class="mode-pop" id="menu-modes" role="menu" aria-label="Modo do menu" hidden></div>
          </div>
          <div class="side-search" id="menu-search-row" inert>
            <div class="side-search-inner">
              <div class="side-search-pad">
                <input type="search" id="menu-search" placeholder="Tarefa, projeto ou máquina" aria-label="Buscar tarefas" autocomplete="off" spellcheck="false">
              </div>
            </div>
          </div>
          <div class="ws-list" id="${LIST_ID}"></div>
          <div class="side-foot" id="side-foot"></div>
          <div class="side-base">
            <button type="button" class="base-link" id="add-project-btn">Adicionar projeto…</button>
            <span class="side-base-actions">
              <button type="button" class="head-btn" id="shortcuts-btn" aria-label="Atalhos de teclado (?)" title="Atalhos de teclado (?)">${ICON_HELP}</button>
              <button type="button" class="head-btn" id="settings-btn" aria-label="Configurações" title="Configurações">${ICON_GEAR}</button>
            </span>
          </div>
          <div class="side-resize" id="menu-resize" role="separator" aria-orientation="vertical" aria-label="Largura do menu" title="Arrastar para ajustar a largura do menu" tabindex="0"></div>
        </aside>
        <div class="backdrop" id="backdrop"></div>
        <main class="main" id="main" tabindex="-1">
          <div class="banner msg danger strip" id="banner" role="alert" hidden>
            <span class="banner-msg" id="banner-msg"></span>
            <button type="button" class="banner-retry" id="banner-retry">Tentar de novo</button>
          </div>
          <div class="empty" id="empty" hidden>
            <p class="empty-title" id="empty-title"></p>
            <p id="empty-body"></p>
            <div class="empty-actions" id="empty-actions"></div>
            <p class="empty-hint">${EMPTY_HINT}</p>
          </div>
        </main>
      </div>
      <div class="keys" id="keybar"></div>
    </div>`;

  const q = <T extends HTMLElement>(sel: string): T => {
    const el = root.querySelector<T>(sel);
    if (!el) throw new Error(`layout: falta ${sel}`);
    return el;
  };

  trackPress();

  // "Ir para o conteúdo": leva o foco ao #main sem trocar o endereço (um #main na URL quebraria o #t= do
  // lançamento). O Tab seguinte cai no primeiro controle da área principal.
  const skipLink = q<HTMLAnchorElement>(".skip-link");
  const main = q("#main");
  skipLink.addEventListener("click", (e) => {
    e.preventDefault();
    main.focus();
  });

  return {
    root: q(".app"),
    tabStrip: q("#tab-strip"),
    menuButton: q<HTMLButtonElement>("#menu-btn"),
    menuBadge: q("#menu-badge"),
    quickSwitchButton: q<HTMLButtonElement>("#quick-switch-btn"),
    newSessionButton: q<HTMLButtonElement>("#new-session-btn"),
    sidebar: q("#sidebar"),
    modeLabel: q("#menu-mode-label"),
    searchButton: q<HTMLButtonElement>("#menu-search-btn"),
    modeButton: q<HTMLButtonElement>("#menu-mode-btn"),
    modePop: q("#menu-modes"),
    searchRow: q("#menu-search-row"),
    searchInput: q<HTMLInputElement>("#menu-search"),
    wsList: q(`#${LIST_ID}`),
    sideFoot: q("#side-foot"),
    menuCloseButton: q<HTMLButtonElement>("#menu-close-btn"),
    addProjectButton: q<HTMLButtonElement>("#add-project-btn"),
    shortcutsButton: q<HTMLButtonElement>("#shortcuts-btn"),
    settingsButton: q<HTMLButtonElement>("#settings-btn"),
    resizeHandle: q("#menu-resize"),
    backdrop: q("#backdrop"),
    main,
    emptyState: q("#empty"),
    emptyTitle: q("#empty-title"),
    emptyBody: q("#empty-body"),
    emptyActions: q("#empty-actions"),
    keybar: q("#keybar"),
    skipLink,
    menuAlert: q("#menu-alert"),
  };
}

// Reflete o estado de interface no DOM. O fundo escuro do menu em telas estreitas
// vem do CSS (irmão seguinte do menu), não daqui. Com aba aberta ou o mural na tela, o vazio some.
// empty: o texto do vazio; null enquanto ele ainda não vale (a lista não chegou), e o vazio fica escondido.
export function renderState(
  l: Layout,
  s: UIState,
  wallShown = false,
  empty: { title: string; body: string } | null = null,
  narrowDrawer = false,
): void {
  l.sidebar.classList.toggle("closed", !s.sidebarOpen);
  l.sidebar.inert = !s.sidebarOpen;
  l.root.classList.toggle("drawer-open", narrowDrawer);
  l.menuButton.setAttribute("aria-expanded", String(s.sidebarOpen));
  l.main.inert = narrowDrawer;
  l.keybar.inert = narrowDrawer;
  l.tabStrip.inert = narrowDrawer;
  l.quickSwitchButton.inert = narrowDrawer;
  l.newSessionButton.inert = narrowDrawer;
  l.emptyState.hidden = s.tabs.length > 0 || wallShown || empty === null;
  if (empty === null) return;
  if (l.emptyTitle.textContent !== empty.title) l.emptyTitle.textContent = empty.title;
  if (l.emptyBody.textContent !== empty.body) l.emptyBody.textContent = empty.body;
}

// O número de tarefas esperando você no canto do ☰: é o que o celular mostra com o menu fechado (as linhas
// fechadas do menu trazem o número delas). Menu aberto, o número já está nas linhas: o selo some. O nome do
// botão passa a dizer quantas esperam.
export function renderMenuBadge(l: Layout, waiting: number, sidebarOpen: boolean): void {
  const text = sidebarOpen ? "" : waitBadge(waiting);
  if (l.menuBadge.textContent !== text) l.menuBadge.textContent = text;
  l.menuBadge.hidden = text === "";
  const name = waiting > 0 ? `Menu, ${waitText(waiting)}` : "Menu";
  if (l.menuButton.getAttribute("aria-label") !== name) l.menuButton.setAttribute("aria-label", name);
  if (l.menuButton.title !== name) l.menuButton.title = name;
}

// Para onde o foco vai ao sair do terminal (Ctrl+Shift+M): a linha atual do menu (a parada de Tab da lista),
// ou o ☰ com o menu fechado ou sem linhas.
export function focusMenu(l: Layout): void {
  const open = !l.sidebar.classList.contains("closed");
  const stop = open ? menuStop(l.wsList) : null;
  (stop ?? l.menuButton).focus();
}

// Faixa de aviso no topo da área principal. Erro de rede, 429 ou 5xx; não bloqueia a tela.
export interface Banner {
  show(message: string, onRetry?: () => void): void;
  hide(): void;
}

export function banner(l: Layout): Banner {
  const el = l.main.querySelector<HTMLElement>("#banner") as HTMLElement;
  const msg = el.querySelector<HTMLElement>("#banner-msg") as HTMLElement;
  const retry = el.querySelector<HTMLButtonElement>("#banner-retry") as HTMLButtonElement;
  return {
    show(text, onRetry) {
      msg.textContent = text;
      retry.onclick = () => onRetry?.();
      retry.hidden = !onRetry;
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
  };
}

let dialogSeq = 0;

// Cria um <dialog> com o conteúdo. dismissable=false impede fechar com Esc. O nome do diálogo é o <h2> dele.
function createDialog(content: HTMLElement, dismissable: boolean): HTMLDialogElement {
  const d = document.createElement("dialog");
  d.className = "app-dialog";
  d.appendChild(content);
  const title = content.querySelector("h2");
  if (title) {
    if (!title.id) title.id = `dlg-title-${++dialogSeq}`;
    d.setAttribute("aria-labelledby", title.id);
  }
  if (!dismissable) {
    d.addEventListener("cancel", (e) => e.preventDefault());
  }
  document.body.appendChild(d);
  return d;
}

// O último botão tocado, para ancorar o menu quando o foco não ficou nele (o Safari não foca o botão ao
// clicar). Vale por um instante: clique de um minuto atrás não é gatilho.
let lastPress: { el: HTMLElement; at: number } | null = null;
const PRESS_MS = 1500;

function trackPress(): void {
  document.addEventListener(
    "click",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>("button, [role=button]") : null;
      lastPress = el ? { el, at: Date.now() } : null;
    },
    true,
  );
}

function recentPress(): HTMLElement | null {
  return lastPress !== null && Date.now() - lastPress.at < PRESS_MS && lastPress.el.isConnected ? lastPress.el : null;
}

// O retângulo do gatilho de cada menu aberto. Um diálogo aberto de dentro de outro (⋯ › Encerrar…) herda o
// do primeiro: o botão ⋯ pode ter sumido da tela (o polling refaz as linhas do menu), e a pergunta abre no
// mesmo lugar em que o menu estava.
const anchorRects = new WeakMap<HTMLElement, Rect>();

// Retângulo com tamanho de verdade (um botão dentro de um menu fechado, display: none, mede 0 por 0).
function usable(r: DOMRect): boolean {
  return r.width > 0 && r.height > 0;
}

// O retângulo do gatilho agora, ou o herdado do menu de fora quando o botão saiu da tela; null sem nenhum.
function triggerRect(anchor: HTMLElement | null, inherited: Rect | null): Rect | null {
  const r = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
  return r !== null && usable(r) ? r : inherited;
}

// Forma do diálogo (popover.ts: DialogForm). "center": formulários, no meio. "menu": menus ⋯ e listas de escolha,
// que seguem o gatilho: popover preso ao botão a partir de 600 px, folha de baixo abaixo disso. "ask": pergunta
// que não se desfaz (confirmDialog): no meio com o fundo escurecido a partir de 600 px, folha abaixo. É só
// posição e forma, por classe (.pop, .sheet): o <dialog> é o mesmo e segue modal.
// shapeDialog põe o diálogo na forma que dialogShape manda e a mantém quando a largura muda com ele aberto
// (abrir o Fold com um menu na tela: a folha de baixo vira popover, e o contrário). Folha: só a classe, o CSS
// faz o resto. Popover: a classe tira a margem automática e a conta de popover.ts dá o canto, pelo retângulo do
// gatilho; ela se refaz quando o conteúdo muda de tamanho (a lista de escolhas chega depois de abrir) e quando
// a janela muda. No meio: nada a fazer (é o <dialog> modal de sempre, com o fundo escurecido). Devolve a função
// que posiciona.
function shapeDialog(d: HTMLDialogElement, form: DialogForm, anchor: HTMLElement | null, inherited: Rect | null): () => void {
  if (form === "center") return () => undefined;
  // O gatilho conhecido no começo; depois, o último retângulo útil (o botão pode sair da tela com a repintura).
  let last: Rect | null = form === "menu" ? triggerRect(anchor, inherited) : null;
  let shape: Shape | null = null;
  const place = (): void => {
    if (form === "menu") last = triggerRect(anchor, last) ?? last;
    const now = dialogShape(form, window.innerWidth, last !== null);
    if (now !== shape) {
      shape = now;
      d.classList.toggle("sheet", now === "sheet");
      d.classList.toggle("pop", now === "pop");
      if (now !== "pop") {
        d.style.left = "";
        d.style.top = "";
      }
    }
    if (now !== "pop" || last === null) return;
    anchorRects.set(d, last);
    const box = d.getBoundingClientRect();
    const p = popoverPosition(last, { w: box.width, h: box.height }, { w: window.innerWidth, h: window.innerHeight });
    d.style.left = `${p.left}px`;
    d.style.top = `${p.top}px`;
  };
  const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
  ro?.observe(d);
  window.addEventListener("resize", place);
  d.addEventListener("close", () => {
    ro?.disconnect();
    window.removeEventListener("resize", place);
  });
  // Roda já aqui, com o diálogo ainda fechado: as classes da forma valem desde o começo. O canto calculado agora
  // sai de uma caixa 0 × 0; openDialog chama place() de novo logo depois do showModal (e o ResizeObserver
  // também), com o tamanho de verdade, antes da primeira pintura.
  place();
  return place;
}

// Abre um diálogo modal com o conteúdo (fundo inerte) e o remove ao fechar. Ao fechar, o navegador devolve o
// foco a quem abriu. Se a repintura do menu trocou esse elemento enquanto o diálogo estava aberto (o polling
// refaz as linhas), o foco cairia no body: aí ele vai para o controle que ocupa o lugar (returnFocus).
export function openDialog(content: HTMLElement, form: DialogForm = "center"): HTMLDialogElement {
  const d = createDialog(content, true);
  // Aberto de dentro de outro diálogo (⋯ -> Renomear…), o opener é o do primeiro (resolveOpener): para onde o
  // foco volta. O gatilho de um menu (menuAnchor) é outra escolha: o do primeiro só se o diálogo de fora também
  // é um menu ancorado; de dentro de Configurações vale o botão apertado, não o ⚙ que as abriu.
  const host = focusHost();
  const opener = resolveOpener(focusedControl(), host, (x) => openers.get(x));
  openers.set(d, opener);
  d.addEventListener("close", () => {
    d.inert = true;
    returnFocus(opener);
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || !d.isConnected) {
      d.remove();
      return;
    }
    let removed = false;
    const finish = (): void => {
      if (removed) return;
      removed = true;
      clearTimeout(timer);
      d.removeEventListener("transitionend", onEnd);
      d.remove();
    };
    const onEnd = (e: TransitionEvent): void => {
      if (e.target === d && (e.propertyName === "opacity" || e.propertyName === "transform")) finish();
    };
    const timer = setTimeout(finish, 220);
    d.addEventListener("transitionend", onEnd);
  });
  const anchor = form === "menu" ? menuAnchor(host !== null && anchorRects.has(host), opener, focusedControl(), recentPress()) : null;
  const place = shapeDialog(d, form, anchor, host ? (anchorRects.get(host) ?? null) : null);
  if (form !== "center") {
    // Um toque fora (no fundo) fecha, como num menu. Numa pergunta isso é Cancelar, o lado seguro.
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
  }
  d.showModal();
  place();
  return d;
}

// O opener que cada diálogo guardou ao abrir (null: nada tinha foco).
const openers = new WeakMap<HTMLElement, HTMLElement | null>();

// O controle com foco, ou null com o foco solto no body.
function focusedControl(): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && a !== document.body ? a : null;
}

// O diálogo que contém o foco; com o foco solto no body (o botão que o tinha acabou de ficar desabilitado),
// o último diálogo aberto.
function focusHost(): HTMLElement | null {
  const a = focusedControl();
  if (a) return a.closest<HTMLElement>("dialog.app-dialog");
  const open = document.querySelectorAll<HTMLElement>("dialog.app-dialog[open]");
  return open.length > 0 ? open[open.length - 1] : null;
}

function returnFocus(opener: HTMLElement | null): void {
  const now = document.activeElement;
  // Outro diálogo ou outro controle já tem o foco (o navegador devolveu, ou a ação abriu outro diálogo).
  if (opener === null || (now !== null && now !== document.body && now !== document.documentElement)) return;
  if (opener.isConnected) {
    opener.focus({ preventScroll: true });
    return;
  }
  // O controle saiu do documento (o polling refez as linhas do menu): a chave de foco dele, ou a da linha, diz
  // qual ocupa o lugar. Era um controle do menu e a linha sumiu (tarefa encerrada com o diálogo aberto): a
  // parada de Tab do menu, a linha em que o cursor está. A escolha é pura (menu-nav.returnTarget).
  const target = returnTarget(focusKeysOf(opener), (fk) => findByFk(document, fk) !== null);
  if (target === null) return;
  (target === "stop" ? menuStop() : findByFk(document, target.fk))?.focus({ preventScroll: true });
}

export interface TokenPrompt {
  show(error?: string): void;
  hide(): void;
}

// Decide se o diálogo de token deve ser reaberto quando o navegador o fecha.
// request() marca que a tela quer o diálogo; release() é chamado ANTES de fechar de propósito.
export class PromptGate {
  private wanted = false;
  request(): void {
    this.wanted = true;
  }
  release(): void {
    this.wanted = false;
  }
  shouldReopen(): boolean {
    return this.wanted;
  }
}

// Diálogo de token. Sem token a tela não funciona, então o diálogo não pode sumir:
// Esc é bloqueado e um fechamento pelo navegador é desfeito se ainda for necessário.
// onSubmit recebe o token digitado (sem espaços nas pontas) e cuida da validação.
export function tokenPrompt(onSubmit: (token: string) => Promise<void>): TokenPrompt {
  const gate = new PromptGate();
  const form = document.createElement("form");
  form.className = "modal";
  form.innerHTML = `
    <h2 id="token-title">Token de acesso</h2>
    <p class="msg">Cole o token gerado com <code>pier token mint &lt;rótulo&gt;</code>.</p>
    <input type="password" name="token" aria-label="Token de acesso" autocomplete="off" spellcheck="false" required>
    <p class="msg danger line" role="alert"></p>
    <button type="submit" class="primary">Entrar</button>`;

  const dialog = createDialog(form, false);
  // Chromium >= 126 ignora preventDefault em cancel após fechamentos repetidos: reabre.
  dialog.addEventListener("close", () => {
    if (gate.shouldReopen()) dialog.showModal();
  });
  // Esc no desktop: bloqueia antes de o cancel acontecer, sem piscar.
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Escape") e.preventDefault();
  });
  const input = form.querySelector("input") as HTMLInputElement;
  const error = form.querySelector(".msg.danger") as HTMLElement;
  bindError(input, error);
  const button = form.querySelector("button") as HTMLButtonElement;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) return;
    button.disabled = true;
    try {
      await onSubmit(token);
    } finally {
      button.disabled = false;
    }
  });

  return {
    show(msg = "") {
      gate.request();
      error.textContent = msg;
      if (!dialog.open) dialog.showModal();
      input.focus();
    },
    hide() {
      gate.release();
      input.value = "";
      error.textContent = "";
      if (dialog.open) dialog.close();
    },
  };
}

const SHORTCUTS: [string[], string][] = [
  [["Alt+K", "Ctrl+Shift+K"], "Troca rápida (tarefas, tmux, projetos e ações)"],
  [["Alt+1..9"], "Ir para aba 1 a 9"],
  [["Alt+[", "Alt+]"], "Aba anterior / próxima"],
  [["Alt+N"], "Nova tarefa"],
  [["Alt+T"], "Novo terminal nesta pasta"],
  [["Alt+W"], "Fechar aba ativa"],
  [["Alt+U"], "Próxima tarefa esperando você"],
  [["Alt+/", ], "Buscar no menu lateral"],
  [["Alt+M", "Alt+0"], "Alternar Mural"],
  [["Ctrl+Shift+Setas"], "Mover quadro no Mural (com foco no quadro)"],
  [["?"], "Folha de atalhos (fora do terminal)"],
  [["Ctrl+Shift+M"], "Sair do terminal para o menu"],
  [["Ctrl+=", "Ctrl+-"], "Aumentar / diminuir letra do terminal"],
  [["Shift+F10"], "Ações (⋯) da linha focada no menu"],
  [["Shift+arrasto"], "Selecionar texto no terminal"],
];

export function renderShortcutList(): HTMLElement {
  const dl = document.createElement("dl");
  dl.className = "kbd-list";
  for (const [keys, desc] of SHORTCUTS) {
    const dt = document.createElement("dt");
    keys.forEach((k, i) => {
      if (i > 0) dt.append(" / ");
      const kbd = document.createElement("kbd");
      kbd.textContent = k;
      dt.append(kbd);
    });
    const dd = document.createElement("dd");
    dd.textContent = desc;
    dl.append(dt, dd);
  }
  return dl;
}

export function openShortcutsDialog(): HTMLDialogElement {
  const box = document.createElement("div");
  box.className = "cfg";
  const head = document.createElement("div");
  head.className = "cfg-head";
  const h2 = document.createElement("h2");
  h2.textContent = "Atalhos de teclado";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn";
  closeBtn.textContent = "Fechar";
  head.append(h2, closeBtn);
  box.append(head, renderShortcutList());
  const d = openDialog(box, "ask");
  d.classList.add("mid");
  closeBtn.addEventListener("click", () => d.close());
  return d;
}
