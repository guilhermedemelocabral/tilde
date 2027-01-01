import "./styles.css";
import { ApiError, getToken, listLaunchers, listSessions, moveAlias, moveSession, moveWorkspace, reconnectAlias, setSessionHarness, setToken, setUnauthorizedHandler, type Launcher, type Listing, type Machine, type Session, type Workspace, type WorkspaceView } from "./api";
import { hiddenTasks, settleArchive, wireArchive } from "./archive";
import { openTrustDialog } from "./dialogs";
import { h } from "./dom";
import { machineIssue } from "./forms";
import { banner, mountLayout, openShortcutsDialog, renderMenuBadge, renderState, tokenPrompt } from "./layout";
import { onDemand, single } from "./lazy";
import { createPoller, POLL_MS } from "./poll";
import { createHarnessBar, guardActive, harnessInput, harnessLaunchers, promptReady } from "./harness";
import { loadKeybarMode } from "./keybar";
import { openNewTask } from "./new-task-dialog";
import { openQuickSwitcher, type SwitcherAction } from "./quick-switcher";
import { pageTitle, waitingCount } from "./page-title";
import { clip, resumeFor } from "./risk";
import { confirmDialog, openChoices } from "./choices";
import { newTerminal, openInterruptedDialog, openSessionMenu, type Actions } from "./session-dialogs";
import { mountToasts, showToast } from "./toast";
import { wireMenuKeys } from "./menu-nav";
import { renderSidebar, runMove, wireRowPress } from "./sidebar";
import { wireMenuHead, wireMenuWidth } from "./menu-controls";
import { firstListState, loadSeen, markSeen, mergeSeen, saveSeen, seedSeen, taskKey, type Seen } from "./menu-model";
import { folderDelta } from "./tree";
import { wireTreeDrag, type TreeLevel } from "./tree-drag";
import { renderTabs } from "./tabs";
import { takeLaunchToken } from "./launch";
import { createTerminalPane } from "./terminal";
import { appShortcut, type AppShortcut } from "./term-keys";
import { followVisualViewport } from "./viewport";
import { closeTab as closeTabState, defaultSidebarOpen, isExternalTab, load, moveTab as moveTabState, NARROW_PX, openTab, pruneFromViews, sameState, save, startOnWall, wallAllowed, type Tab, type UIState } from "./state";
import { emptyStateText, findSession, Generation, hideTasks, sessionTitle, tabInfo, taskCounts } from "./view";
import { createWall } from "./wall";
import { wireDrag } from "./wall-input";

// Armazenamento real do navegador, ou memória da página se ele não estiver acessível.
function pickStorage(): Storage {
  try {
    const ls = globalThis.localStorage;
    ls.getItem("pier.probe");
    return ls;
  } catch {
    return memoryStorage();
  }
}

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i) => Array.from(m.keys())[i] ?? null,
    removeItem: (k) => {
      m.delete(k);
    },
    setItem: (k, v) => {
      m.set(k, String(v));
    },
  };
}

const storage = pickStorage();

// Token de lançamento (#t=) antes de qualquer leitura de token: vai para a memória e para o
// armazenamento, e sai da URL.
const launch = takeLaunchToken(globalThis.location?.hash ?? "");
if (launch.token !== null) {
  setToken(launch.token);
  history.replaceState(null, "", location.pathname + location.search + launch.rest);
}

const rootEl = document.getElementById("app");
if (!rootEl) throw new Error("falta #app no index.html");

const layout = mountLayout(rootEl);
const bar = banner(layout);
// Cabeçalho do menu (busca e modos) e a largura dele. Mudar o modo ou a busca repinta.
const menuHead = wireMenuHead(layout, storage, () => paint());
wireMenuWidth(layout, storage);
// Tarefas vistas neste aparelho (wsId/sid -> activity). null até a primeira listagem gravar o começo.
let seen: Seen = loadSeen(storage);
let ui: UIState = load(storage, defaultSidebarOpen(globalThis.innerWidth));
// Última lista vinda da API: alimenta o menu lateral e as abas.
let views: WorkspaceView[] = [];
// Máquinas da mesma listagem (ao lado de views); a árvore do menu lateral (Tarefa 8) as usa.
let machines: Machine[] = [];
// A primeira listagem já foi aplicada: antes dela não há números para a tela sem aba.
let listed = false;
// Um pedido de listagem falhou antes de alguma chegar: o menu sai do "Carregando projetos…" e diz que não carregou
// (menu-model.firstListState); a faixa de erro diz por quê e o polling tenta de novo.
let listFailed = false;
// Lançadores configurados: a barra de harness mostra os que têm comando.
let launchers: Launcher[] = [];
// Harness digitado há pouco, por sessão (chave wsId/sid): até a listagem confirmar um programa ou
// passarem 10 s, a sessão não conta como pronta (a sondagem ainda mostra "shell").
const guards = new Map<string, { tab: Tab; at: number }>();
// Quando a listagem aplicada foi pedida (antes do envio ela não vale para a guarda). performance.now(), como
// o envio da guarda e a leitura do Mural (wall-sync): relógio que não anda para trás com um acerto de hora.
let listedAt = 0;
// Cada mutação do usuário avança a geração: uma carga que começou antes não pode mais aplicar seus dados.
const gen = new Generation();

// O Mural existe em toda tela larga (APK com o Fold aberto também), depois da primeira listagem: antes dela a
// aba não tem o que mostrar e piscaria. Só a largura e a listagem decidem; a chave própria do motor não entra.
const wallOk = (): boolean => listed && wallAllowed(globalThis.innerWidth);
const wallOn = (): boolean => wallOk() && ui.wall === true;
// Aba que o terminal e a barra de harness mostram: no mural, o quadro ampliado (Tarefa 12); senão a aba ativa.
const shownTab = (): Tab | null => (wallOn() ? wall.zoomed() : ui.tabs[ui.active] ?? null);
// Texto da tela sem aba: só depois da primeira listagem (antes dela não há números). null esconde a tela.
function emptyContent(): { title: string; body: string } | null {
  if (!listed) return null;
  const n = taskCounts(views);
  return emptyStateText(n.tasks, n.machines, machines.length > 0);
}

// Sessão de uma aba (null se a aba é nula ou a sessão sumiu da lista).
function sessionOf(t: Tab | null): Session | null {
  const found = t ? findSession(views, t) : null;
  return found ? found.view.sessions[found.index] : null;
}

// A tarefa na tela (aba ativa ou quadro ampliado), com a página visível, fica lida até a activity atual.
function noteSeen(t: Tab | null): void {
  if (seen === null || t === null || document.visibilityState !== "visible") return;
  const s = sessionOf(t);
  if (!s || s.activity === "") return;
  const key = taskKey(t.wsId, t.sid);
  const next = markSeen(seen, key, s.activity);
  if (next[key] === seen[key]) return;
  // Junta com o que outra aba deste navegador gravou depois (menu-model.mergeSeen), em vez de gravar por cima.
  seen = mergeSeen(loadSeen(storage), next) ?? next;
  saveSeen(storage, seen);
}

// Modo da barra de teclas (⚙ › Tela). O CSS decide o resto: no teclado completo ela fica off.
function applyKeybarMode(): void {
  layout.root.dataset.keys = loadKeybarMode(storage);
}

applyKeybarMode();

let emptyActKey = "";

function firstCandidateTab(vs: WorkspaceView[]): { tab: Tab; waiting: boolean } | null {
  for (const v of vs) {
    if (v.error) continue;
    for (const s of v.sessions) {
      if (s.state === "waiting") return { tab: { wsId: v.workspace.id, sid: s.id }, waiting: true };
    }
  }
  for (const v of vs) {
    if (v.error) continue;
    for (const s of v.sessions) {
      if (s.state !== "interrupted") return { tab: { wsId: v.workspace.id, sid: s.id }, waiting: false };
    }
  }
  return null;
}

function renderEmptyActions(live: WorkspaceView[], waiting: number, wallReady: boolean): void {
  if (layout.emptyState.hidden) {
    if (emptyActKey !== "") {
      emptyActKey = "";
      layout.emptyActions.replaceChildren();
    }
    return;
  }
  const cand = firstCandidateTab(live);
  const key = JSON.stringify([machines.length === 0, views.length === 0, cand?.tab.wsId ?? "", cand?.tab.sid ?? "", cand?.waiting ?? false, waiting > 0, ui.sidebarOpen, wallReady]);
  if (key === emptyActKey) return;
  emptyActKey = key;
  const btns: HTMLElement[] = [];
  if (machines.length === 0) {
    btns.push(
      h("button", {
        cls: "btn primary",
        text: "Adicionar máquina",
        attrs: { type: "button" },
        on: { click: () => void openSettingsPanel({ expand: "machines", autoAdd: true }) },
      }),
      h("button", {
        cls: "btn",
        text: "Importar do ~/.ssh/config",
        attrs: { type: "button" },
        on: { click: () => void openSettingsPanel({ expand: "machines", autoImport: true }) },
      }),
    );
  } else if (views.length === 0) {
    btns.push(
      h("button", {
        cls: "btn primary",
        text: "Adicionar projeto…",
        attrs: { type: "button" },
        on: { click: () => void pickFolder(() => refresh()) },
      }),
      h("button", {
        cls: "btn",
        text: "Configurações",
        attrs: { type: "button" },
        on: { click: () => void openSettingsPanel() },
      }),
    );
  } else {
    btns.push(
      h("button", {
        cls: "btn primary",
        text: "Nova tarefa",
        attrs: { type: "button" },
        on: { click: () => openTaskPicker(false) },
      }),
    );
    if (cand !== null) {
      btns.push(
        h("button", {
          cls: "btn",
          text: cand.waiting ? "Ver tarefa esperando" : "Abrir tarefa",
          attrs: { type: "button" },
          on: { click: () => actions.openSession(cand.tab, false) },
        }),
      );
    }
    if (!ui.sidebarOpen) {
      btns.push(
        h("button", {
          cls: "btn",
          text: "Abrir menu",
          attrs: { type: "button" },
          on: { click: () => update({ ...ui, sidebarOpen: true }) },
        }),
      );
    } else if (wallReady) {
      btns.push(
        h("button", {
          cls: "btn",
          text: "Abrir Mural",
          attrs: { type: "button" },
          on: { click: () => update({ ...ui, wall: true }) },
        }),
      );
    }
  }
  layout.emptyActions.replaceChildren(...btns);
}

function paint(): void {
  const shown = shownTab();
  noteSeen(shown);
  // Tarefas esperando você: no título da aba do navegador ("(N) Tilde") e no ☰. Sem as que estão na janela do
  // Desfazer do arquivar (a linha já sumiu do menu, o número não pode contá-la).
  const live = hideTasks(views, hiddenTasks());
  const waiting = waitingCount(live);
  const title = pageTitle(waiting);
  if (document.title !== title) document.title = title;
  const narrow = globalThis.matchMedia(`(width < ${NARROW_PX}px)`).matches;
  renderMenuBadge(layout, waiting, ui.sidebarOpen);
  renderState(layout, ui, wallOn(), emptyContent(), narrow && ui.sidebarOpen);
  renderEmptyActions(live, waiting, wallOk());
  const noSessions = listed && taskCounts(views).tasks === 0;
  layout.emptyState.dataset.noSessions = noSessions ? "true" : "false";
  const noMachines = listed && machines.length === 0;
  layout.addProjectButton.disabled = noMachines;
  layout.addProjectButton.title = noMachines ? "Adicione uma máquina primeiro" : "";
  layout.newSessionButton.title = noMachines ? "Adicione uma máquina primeiro" : "Nova tarefa (Alt+N)";
  renderTabs(layout, ui, views, actions, wallOk() ? { shown: wallOn(), open: () => update({ ...ui, wall: true }) } : null, machines);
  // A tarefa arquivada espera a janela do Desfazer (archive.ts): a linha some do menu, o resto da tela segue.
  renderSidebar(layout, machines, live, shown, actions, wallOk() ? wall.onWallKeys() : new Set(), { mode: menuHead.mode(), q: menuHead.query(), seen, list: firstListState(listed, listFailed) });
  const curFound = shown ? findSession(views, shown) : null;
  const ctxText = curFound ? `${curFound.view.workspace.alias} · ${curFound.view.workspace.dir}` : "";
  harness.render(harnessLaunchers(launchers), sessionOf(shown), ctxText);
  const zoomed = wall.zoomed();
  pane.sync(shown, views, machines, { singleSocket: wallOn() });
  pane.retain(zoomed ? [...ui.tabs, zoomed] : ui.tabs);
  wall.setActive(wallOn());
  wall.sync(views, listedAt);
}

function update(next: UIState): void {
  const sidebarChanged = next.sidebarOpen !== ui.sidebarOpen;
  ui = next;
  save(storage, ui);
  paint();
  if (sidebarChanged) pane.refit();
}

// Ações que os menus, seletores e abas pedem à tela.
const actions: Actions = {
  openSession(t, fromSidebar) {
    gen.bump();
    const narrow = globalThis.matchMedia(`(width < ${NARROW_PX}px)`).matches;
    update({ ...openTab(ui, t), sidebarOpen: fromSidebar && narrow ? false : ui.sidebarOpen, wall: false });
  },
  activateTab(i) {
    update({ ...ui, active: i, wall: false });
  },
  closeTab(i) {
    gen.bump();
    update(closeTabState(ui, i));
  },
  moveTab(from, to) {
    update(moveTabState(ui, from, to));
  },
  refresh() {
    refresh();
  },
  pickFolder(alias) {
    void pickFolder(() => refresh(), alias);
  },
  moveFolder: (id, delta) => moveFolder(id, delta),
  resumeFor: (s) => resumeFor(launchers, s.cmd),
  launchers: () => launchers,
  // O Mural só vale na web larga, e depois de o motor responder (wall.load); antes disso não há quadro a oferecer.
  wall: () => (wallOk() && wall.ready() ? wall : null),
  trustMachine: (alias) => openTrustDialog(alias, () => refresh()),
  reconnectMachine: (alias) => void reconnectMachine(alias),
  isReconnecting: (alias) => reconnectingAliases.has(alias),
};

const reconnectingAliases = new Set<string>();

async function reconnectMachine(alias: string): Promise<void> {
  if (reconnectingAliases.has(alias)) return;
  reconnectingAliases.add(alias);
  paint();
  showToast(`Reconectando a ${alias}…`, { ms: 2000 });
  try {
    const r = await reconnectAlias(alias);
    pane.reconnectAlias(alias);
    wall.reconnectAlias(alias);
    refresh();
    if (r.result === "ok") {
      showToast(`Conectado a ${alias}`, { ms: 3000 });
    } else if (r.result === "hostkey-unknown") {
      openTrustDialog(alias, () => refresh());
    } else {
      const issue = machineIssue(`sem conexão: ${r.result}`);
      showToast(`${alias}: ${issue.text}`, { alert: true, ms: 6000 });
    }
  } catch (e) {
    showToast(`Não reconectei ${alias}: ${errorText(e)}`, { alert: true, ms: 6000 });
  } finally {
    reconnectingAliases.delete(alias);
    paint();
  }
}

// Mover pasta: o passo vem contado entre as pastas do menu; a ~ vazia (escondida) está na lista do
// motor, então o passo é convertido (tree.folderDelta). Sem sair do lugar, não chama o motor.
function moveFolder(id: string, delta: number): Promise<void> {
  const d = folderDelta(views, id, delta);
  return d === 0 ? Promise.resolve() : moveWorkspace(id, d);
}

// Barra de harness em cima do terminal: tocar num lançador digita o comando nesta sessão. O chip que some com o
// foco nele (o agente parou) devolve o foco ao terminal.
const harness = createHarnessBar(
  (l) => void pickHarness(l),
  () => pane.focus(),
);

// Terminal da aba ativa. Sessão que acaba fecha a aba; interrompida abre o diálogo.
const pane = createTerminalPane({
  layout,
  storage,
  bar: harness.el,
  onGone(t) {
    const i = ui.tabs.findIndex((x) => x.wsId === t.wsId && x.sid === t.sid);
    if (i >= 0) actions.closeTab(i);
    refresh();
  },
  onInterrupted(v, s) {
    openInterruptedDialog(v, s, actions);
  },
  onReconnect: (alias) => void reconnectMachine(alias),
  onTrust: (alias) => openTrustDialog(alias, () => refresh()),
  onShortcut: (sc) => handleShortcut(sc),
});

// Escolher ou criar tarefa diretamente num quadro vazio do Mural.
function openTilePicker(tile: number): void {
  const live = hideTasks(views, hiddenTasks());
  const rank = (st: string): number => (st === "waiting" ? 0 : st === "working" ? 1 : 2);
  const entries: { v: WorkspaceView; s: Session }[] = [];
  for (const v of live) {
    if (v.error) continue;
    for (const s of v.sessions) {
      if (s.state !== "interrupted") entries.push({ v, s });
    }
  }
  entries.sort((a, b) => rank(a.s.state) - rank(b.s.state));
  openChoices(
    `Quadro ${tile + 1}`,
    () => [
      ...entries.map(({ v, s }) => {
        const tab: Tab = { wsId: v.workspace.id, sid: s.id };
        const already = wall.has(tab);
        return {
          label: sessionTitle(v, s),
          sub: `${v.workspace.alias}${already ? " · já no Mural" : ""}`,
          run: () => {
            wall.put(tab, tile);
            showToast(`No Mural, quadro ${tile + 1}: ${clip(sessionTitle(v, s), 40)}`, { ms: 3000 });
          },
        };
      }),
      {
        label: "Nova tarefa neste quadro…",
        separated: entries.length > 0,
        run: () => {
          openTaskPicker(false, { wallTile: tile, title: `Nova tarefa no quadro ${tile + 1}` });
        },
      },
    ],
    { closeLabel: "Cancelar" },
  );
}

// Mural: depois de pane, na área principal. Quadros ao vivo só com a aba Mural na tela.
const wall = createWall({
  main: layout.main,
  storage,
  sidebar: layout.sidebar,
  onChange: () => paint(),
  onInterrupted: (v, s) => openInterruptedDialog(v, s, actions),
  onMenu: (v, s) =>
    openSessionMenu(
      v,
      v.sessions.findIndex((x) => x.id === s.id),
      s,
      actions,
    ),
  onPickEmpty: (tile) => openTilePicker(tile),
  onReconnect: (alias) => void reconnectMachine(alias),
  onShortcut: (sc) => handleShortcut(sc),
  refresh,
});

// Arrastar sessões do menu, das abas e dos cabeçalhos do Mural (swap, reordenar abas, split 2×1).
const wallDragOn = (): boolean => wallOn() && wall.zoomed() === null && !wall.editing();
wireDrag({
  sources: [layout.tabStrip, layout.wsList, wall.gridEl],
  enabled: wallDragOn,
  splitMain: layout.main,
  canSplit: () => {
    const cur = shownTab();
    return !wallOn() && wallOk() && wall.ready() && cur !== null && !isExternalTab(cur);
  },
  onSplit: (dragged, side) => {
    const cur = shownTab();
    if (!cur || isExternalTab(cur)) return;
    const left = side === "left" ? dragged : cur;
    const right = side === "left" ? cur : dragged;
    wall.openSplit(left, right);
    update({ ...ui, wall: true });
    showToast("Aberto lado a lado no Mural", { ms: 2500 });
  },
  canReorderTab: () => ui.tabs.length > 1,
  onReorderTab: (from, to) => actions.moveTab?.(from, to),
  kanbanBegin: (t, x, y) => wall.kanbanBegin(t, x, y),
  kanbanMove: (x, y) => wall.kanbanMove(x, y),
  kanbanCommit: () => wall.kanbanCommit(),
  kanbanCancel: () => wall.kanbanCancel(),
  label: (t) => tabInfo(views, t, machines).title,
  onDrop: (t, i) => wall.drop(t, i),
});

// Arrastar a alça ⠿ para reordenar máquinas, pastas e tarefas. Erro vai para o pé do menu.
function moveTreeItem(level: TreeLevel, key: string, delta: number): Promise<void> {
  if (level === "machine") return moveAlias(key, delta);
  if (level === "folder") return moveFolder(key, delta);
  const cut = key.indexOf("/"); // chave da tarefa: "wsId/sid" (ids em hex, sem barra)
  return moveSession(key.slice(0, cut), key.slice(cut + 1), delta);
}
wireTreeDrag(layout.wsList, (level, key, delta) => runMove(actions, () => moveTreeItem(level, key, delta)));
// Toque longo numa linha do menu abre o ⋯ dela (com o Mural na tela, o mesmo toque arrasta para ele).
wireRowPress(layout.wsList, wallDragOn);
// Teclado do menu: uma parada de Tab, setas, → e ← para abrir e fechar, Enter, Shift+F10.
wireMenuKeys(layout.wsList);

// Teclado virtual: a tela acompanha a altura visível (a barra de teclas continua acima do teclado).
// Vem depois de pane: followVisualViewport chama onChange logo na primeira vez.
followVisualViewport(() => pane.refit());

const isNarrow = (): boolean => globalThis.matchMedia(`(width < ${NARROW_PX}px)`).matches;

function setSidebarOpen(open: boolean): void {
  const narrow = isNarrow();
  update({ ...ui, sidebarOpen: open });
  if (!narrow) return;
  if (open) layout.menuCloseButton.focus();
  else layout.menuButton.focus();
}

layout.menuButton.addEventListener("click", () => setSidebarOpen(!ui.sidebarOpen));
layout.backdrop.addEventListener("click", () => setSidebarOpen(false));

// Ao cruzar para telas estreitas (dobrar o aparelho), o menu aberto se fecha; a aba Mural some ou volta.
globalThis.matchMedia(`(width < ${NARROW_PX}px)`).addEventListener("change", (e) => {
  if (e.matches && ui.sidebarOpen) update({ ...ui, sidebarOpen: false });
  ensureWall();
  paint();
});

function isUnauthorized(e: unknown): boolean {
  return e instanceof ApiError && e.status === 401;
}

function errorText(e: unknown): string {
  if (isUnauthorized(e)) return "Token inválido ou revogado.";
  if (e instanceof Error) return e.message;
  return "Falha inesperada.";
}

// Lista de lançadores da API: carregada no início, depois do token e ao fechar ⚙.
async function loadLaunchers(): Promise<void> {
  try {
    launchers = await listLaunchers();
    harness.setError("");
    paint();
  } catch (e) {
    harness.setError(`Não carreguei os lançadores: ${errorText(e)}`);
  }
}

// Solta as guardas que já valem menos: sessão sem listagem nova que mostre programa, ou com 10 s.
function settleGuards(): void {
  const now = performance.now();
  for (const [k, g] of guards) {
    const found = findSession(views, g.tab);
    const state = found ? found.view.sessions[found.index].state : null;
    if (!guardActive(g.at, state, listedAt, now)) guards.delete(k);
  }
}

// Digita o comando do lançador na sessão da aba ativa e grava o harness nela.
async function pickHarness(l: Launcher): Promise<void> {
  const t = shownTab();
  const found = t ? findSession(views, t) : null;
  if (!t || !found) return;
  const s = found.view.sessions[found.index];
  settleGuards();
  const key = `${t.wsId}/${t.sid}`;
  const sentAt = guards.get(key)?.at ?? null;
  if (!promptReady(s.state, sentAt, listedAt, performance.now())) {
    const ok = await confirmDialog("Digitar mesmo assim?", `Há um programa rodando neste terminal. Digitar "${l.cmd}" mesmo assim?`, { ok: "Digitar" });
    if (!ok) return;
  }
  harness.setError("");
  if (!pane.send(harnessInput(l.cmd))) {
    harness.setError("Terminal desconectado. Espere reconectar e toque de novo.");
    return; // nada digitado, nada gravado
  }
  guards.set(key, { tab: { wsId: t.wsId, sid: t.sid }, at: performance.now() });
  try {
    await setSessionHarness(t.wsId, t.sid, l.name);
  } catch (e) {
    harness.setError(`O comando foi digitado, mas o nome não foi gravado: ${errorText(e)}`);
  }
  refresh();
}

let initialAutoPlaced = false;

// Poda as abas com a lista nova e repinta.
// Se a poda não mudou o estado, só repinta a lista (sem salvar nem repintar as abas).
// startedAt: quando o pedido da listagem começou (a guarda só aceita listagem pedida depois do envio).
function applyViews(l: Listing, startedAt: number): void {
  const first = !listed;
  views = l.workspaces;
  machines = l.machines;
  listed = true;
  // Primeira listagem num aparelho sem tilde.seen: tudo o que existe conta como lido. Se outra aba gravou
  // depois que esta abriu, vale o que ela gravou.
  if (seen === null) seen = loadSeen(storage);
  if (seen === null) {
    seen = seedSeen(l.workspaces);
    saveSeen(storage, seen);
  }
  listedAt = startedAt;
  settleGuards();
  settleArchive(l.workspaces);
  let next = pruneFromViews(ui, l.workspaces, l.machines);
  // Tela inicial: sem aba de tarefa aberta, abre no Mural só quando ele já tem tarefas salvas; senão, se há uma
  // tarefa esperando você, abre direto nela. Só na primeira listagem: fechar a última aba depois não força.
  if (first && next.tabs.length === 0) {
    if (startOnWall(next.tabs.length, wallOk(), wall.ready() && wall.hasSlots())) {
      next = { ...next, wall: true };
      initialAutoPlaced = true;
    } else {
      const cand = firstCandidateTab(l.workspaces);
      if (cand !== null && cand.waiting) {
        next = { ...openTab(next, cand.tab), wall: false };
        initialAutoPlaced = true;
      }
    }
  }
  ensureWall();
  if (sameState(next, ui)) paint();
  else update(next);
}

// Carga periódica (poll.ts) e cargas pedidas pela tela. Um 401 não cai aqui: a API já limpou
// o token e abriu o pedido de token; o polling para até o token voltar.
async function loadViews(): Promise<void> {
  const mark = gen.mark();
  const startedAt = performance.now();
  try {
    const l = await listSessions();
    // Resposta de antes de uma mutação: descartada; o pedido enfileirado traz os dados novos.
    if (!gen.isCurrent(mark)) return;
    bar.hide();
    applyViews(l, startedAt);
  } catch (e) {
    if (isUnauthorized(e)) {
      poller.stop();
      return;
    }
    bar.show(errorText(e), () => refresh());
    if (!listed && !listFailed) {
      listFailed = true;
      paint();
    }
    // O erro sobe para o poller: ele recua (2, 4, 8, 16 s, até 30) em vez de pedir de novo a cada 2 s.
    throw e;
  }
}

// O Mural carrega uma vez, na primeira vez que a tela é larga e autenticada: no celular e no Fold fechado ele não
// existe, e pedir /api/wall e montar os quadros seria carga sem tela. Ao abrir o Fold, a mudança de largura chama de novo.
let wallRequested = false;
function ensureWall(): void {
  if (wallRequested || !getToken() || !wallAllowed(globalThis.innerWidth)) return;
  wallRequested = true;
  void wall.load().then(() => {
    if (!initialAutoPlaced && listed && ui.tabs.length === 0 && wallOk() && wall.hasSlots()) {
      initialAutoPlaced = true;
      update({ ...ui, wall: true });
    }
  });
}

const poller = createPoller(loadViews, {
  intervalMs: () => (listed && machines.length === 0 ? 15_000 : POLL_MS),
});

function refresh(): void {
  gen.bump();
  poller.now();
}

// Telas que só abrem por pedido vêm por import() (lazy.ts), fora do pacote inicial. Se a carga falha, um aviso
// diz o que não abriu.
const loadFailed = (message: string): void => void showToast(message, { alert: true, ms: 8000 });

// ⚙ Configurações. Mudar um cadastro recarrega a lista e os lançadores; mudar só a barra de teclas reaplica o
// atributo da tela (sem pedir lista nenhuma). single: um segundo toque enquanto o pedaço ainda chega não abre
// outro diálogo por cima (lazy.ts).
const openSettingsPanel = single(async (opts: { expand?: "machines"; autoAdd?: boolean; autoImport?: boolean } = {}): Promise<void> => {
  const m = await onDemand(() => import("./settings"), "as configurações", loadFailed);
  m?.openSettings({
    storage,
    onChanged: () => {
      refresh();
      void loadLaunchers();
    },
    onKeybarMode: applyKeybarMode,
    onFontSize: () => {
      pane.reloadFont();
      paint();
    },
    onReconnect: (alias) => reconnectMachine(alias),
    ...opts,
  });
});

// Navegador de pastas: escolhe uma pasta remota e a crava como workspace (onPicked). Uma abertura por vez, como ⚙.
const pickFolder = single(
  async (
    onPicked: (ws: Workspace) => Promise<void> | void,
    alias: string = "",
    pickerOpts: { title?: string; openLabel?: string } = {},
  ): Promise<void> => {
    const m = await onDemand(() => import("./folder-picker"), "o navegador de pastas", loadFailed);
    m?.openFolderPicker({
      workspaces: views.map((v) => v.workspace),
      onPicked,
      alias,
      onOpenSettings: () => void openSettingsPanel(),
      ...pickerOpts,
    });
  },
);

function openTaskPicker(fromSidebar: boolean, opts: { wallTile?: number; title?: string } = {}): void {
  openNewTask(
    machines,
    views,
    actions,
    (onPicked) => void pickFolder(onPicked, "", { title: "Abrir pasta", openLabel: "Abrir esta pasta" }),
    fromSidebar,
    opts,
  );
}

// Cadastros: ⚙ (rodapé do menu) abre as configurações, ? abre atalhos e "Adicionar projeto…" abre pastas.
layout.settingsButton.addEventListener("click", () => void openSettingsPanel());
layout.shortcutsButton.addEventListener("click", () => openShortcutsDialog());
layout.quickSwitchButton.addEventListener("click", () => openSwitcher());
layout.addProjectButton.addEventListener("click", () => void pickFolder(() => refresh()));
layout.sidebar.addEventListener("transitionend", (e) => {
  if (e.target === layout.sidebar && e.propertyName === "width") pane.refit();
});

// Voltar à página: as marcas de lida de outra aba entram, a tarefa na tela fica lida e o tempo das linhas se
// atualiza.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  seen = mergeSeen(loadSeen(storage), seen);
  paint();
});

// Os dois + (cabeçalho do menu e barra do topo) abrem "Nova tarefa": a lista de projetos com filtro e,
// no fim, "Outra pasta…" (navegador de pastas). O do menu fecha o menu no celular depois de criar.
layout.menuCloseButton.addEventListener("click", () => setSidebarOpen(false));
layout.newSessionButton.addEventListener("click", () => openTaskPicker(false));

function openSwitcher(): void {
  if (document.querySelector("dialog[open]")) return;
  openQuickSwitcher({
    machines,
    views: hideTasks(views, hiddenTasks()),
    wallOk: wallOk(),
    active: shownTab(),
    onSelect: (action: SwitcherAction) => {
      if (action.kind === "tab" || action.kind === "external") {
        actions.openSession(action.tab, false);
      } else if (action.kind === "project") {
        const ws = views.find((v) => v.workspace.id === action.wsId)?.workspace;
        if (ws) void newTerminal(ws, actions, false, "").catch((e) => showToast(`Não criei terminal: ${errorText(e)}`, { alert: true, ms: 6000 }));
      } else if (action.kind === "wall") {
        if (wallOk()) update({ ...ui, wall: !wallOn() });
      } else if (action.kind === "new-task") {
        openTaskPicker(false);
      } else if (action.kind === "settings") {
        void openSettingsPanel();
      } else if (action.kind === "shortcuts") {
        openShortcutsDialog();
      }
    },
  });
}

function handleShortcut(sc: AppShortcut): void {
  switch (sc.kind) {
    case "quick-switch":
      openSwitcher();
      return;
    case "new-task":
      openTaskPicker(false);
      return;
    case "new-here": {
      const t = shownTab();
      if (t !== null && !isExternalTab(t)) {
        const ws = views.find((v) => v.workspace.id === t.wsId)?.workspace;
        if (ws) {
          void newTerminal(ws, actions, false, "").catch((e) => showToast(`Não criei terminal: ${errorText(e)}`, { alert: true, ms: 6000 }));
          return;
        }
      }
      openTaskPicker(false);
      return;
    }
    case "close-tab":
      if (!wallOn() && ui.active >= 0 && ui.active < ui.tabs.length) {
        actions.closeTab(ui.active);
      }
      return;
    case "wall":
      if (wallOk()) update({ ...ui, wall: !wallOn() });
      return;
    case "search":
      if (!ui.sidebarOpen) update({ ...ui, sidebarOpen: true });
      menuHead.openSearch();
      return;
    case "next-waiting": {
      const live = hideTasks(views, hiddenTasks());
      const waiting: Tab[] = [];
      for (const v of live) {
        if (v.error) continue;
        for (const s of v.sessions) {
          if (s.state === "waiting") waiting.push({ wsId: v.workspace.id, sid: s.id });
        }
      }
      if (waiting.length === 0) return;
      const cur = shownTab();
      const idx = cur ? waiting.findIndex((t) => t.wsId === cur.wsId && t.sid === cur.sid) : -1;
      actions.openSession(waiting[(idx + 1) % waiting.length], false);
      return;
    }
    case "tab-prev":
      if (ui.tabs.length === 0) return;
      actions.activateTab(ui.active <= 0 ? ui.tabs.length - 1 : ui.active - 1);
      return;
    case "tab-next":
      if (ui.tabs.length === 0) return;
      actions.activateTab((ui.active + 1) % ui.tabs.length);
      return;
    case "tab":
      if (sc.index >= 0 && sc.index < ui.tabs.length) actions.activateTab(sc.index);
      return;
  }
}

// Atalhos globais fora do terminal: delegam para appShortcut() (mesma regra usada dentro do xterm).
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
  const active = document.activeElement;
  const inTerm = !!active?.closest(".term-screen, .tile-term");
  if (inTerm) return;
  const inField = !!active?.closest("input, textarea, select, [contenteditable]");
  const sc = appShortcut(e);
  if (sc !== null) {
    if (inField && sc.kind !== "quick-switch") return;
    e.preventDefault();
    handleShortcut(sc);
    return;
  }
  if (e.key === "Escape" && isNarrow() && ui.sidebarOpen) {
    e.preventDefault();
    setSidebarOpen(false);
    return;
  }
  if (!inField && !e.ctrlKey && !e.altKey && !e.metaKey && e.key === "?") {
    e.preventDefault();
    openShortcutsDialog();
  }
});

// O token só é guardado depois de a API aceitá-lo.
const prompt = tokenPrompt(async (token) => {
  try {
    const startedAt = performance.now();
    const l = await listSessions(token);
    setToken(token);
    bar.hide();
    ensureWall();
    applyViews(l, startedAt);
    prompt.hide();
    poller.start();
    void loadLaunchers();
  } catch (e) {
    prompt.show(isUnauthorized(e) ? "Token inválido" : errorText(e));
  }
});

// Um 401 com o token guardado limpa o token e pede de novo.
setUnauthorizedHandler(() => prompt.show("Token inválido ou revogado."));

// Região viva dos avisos ("Arquivada · Desfazer") e o despejo do arquivar adiado quando a página sai.
mountToasts();
wireArchive(() => paint());

paint();

if (getToken()) {
  ensureWall();
  poller.start();
  void loadLaunchers();
} else {
  prompt.show();
}
