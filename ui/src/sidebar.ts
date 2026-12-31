// Menu lateral estilo ZCode: Por projeto, Por máquina, Recentes e Não lidas, e o pé (Arquivadas). Encerrar
// uma tarefa fica no ⋯ dela (session-dialogs). As listas, a busca, o tempo e as não lidas vêm de menu-model.ts.
// Teclado: Por projeto e Por máquina são uma árvore (role=tree), Recentes e Não lidas uma lista
// (role=listbox); o foco, o tabindex que anda e as teclas estão em menu-nav.ts.
// Repintura por linha (morph.ts): a lista nova é montada fora do documento e comparada com a da tela; só as
// linhas cuja assinatura mudou (o HTML que elas têm, ou seja, só o que se vê) são trocadas.
import { sessionAction, type ExternalTmux, type Session, type Machine, type WorkspaceView } from "./api";
import { errorText, h } from "./dom";
import { machineIssue } from "./forms";
import { clip } from "./risk";
import { wireGesture } from "./gesture";
import { ICON_CHEVRON, ICON_FOLDER_PLUS, ICON_GRIP, ICON_MORE, ICON_PLUS, ICON_RECONNECT, ICON_WALL, glyph, iconFor, stateIcon } from "./icons";
import type { Layout } from "./layout";
import { freshMessages } from "./live";
import { focusState, footState, restoreFocus, restoreFootFocus, setStop } from "./menu-nav";
import { asBox, morphList } from "./morph";
import {
  HOME_LABEL,
  agentLabel,
  countWaiting,
  cutList,
  emptyNote,
  matches,
  normalize,
  projectList,
  recentList,
  relTime,
  unreadList,
  type ListState,
  type MenuMode,
  type ProjectGroup,
  type Seen,
  type TaskItem,
  waitBadge,
  waitText,
} from "./menu-model";
import { confirmDialog } from "./choices";
import { newTerminal, openInterruptedDialog, openMachineMenu, openSessionMenu, openStartTaskMenu, openWorkspaceMenu, type Actions } from "./session-dialogs";
import { isExternalTab, externalAlias, makeExternalTab, type Tab } from "./state";
import { buildTree, folderKey, loadCollapsed, machineKey, saveCollapsed, setCollapsed, taskHint, type TreeMachine } from "./tree";
import { isReordering } from "./tree-drag";
import { archivedCount, asIconState, sessionTitle } from "./view";

// O que o cabeçalho do menu decide (menu-controls.ts) e o que o aparelho já viu (main.ts). list: o desfecho da
// primeira listagem (menu-model.firstListState); carregando, a lista diz "Carregando projetos…" e fica com
// aria-busy; falhou, diz que não carregou, sem aria-busy (menu-model.emptyNote).
export interface MenuView {
  mode: MenuMode;
  q: string;
  seen: Seen;
  list: ListState;
}

// Estado só de tela: sobrevive às repinturas do polling, não ao recarregar a página.
let archivedOpen = false;
// Erro da última ação do pé do menu. Só some na próxima ação do pé, nunca no polling.
let footErr = "";
// Itens arquivados com ação em curso ("ws/sid"): os botões ficam desabilitados.
const busy = new Set<string>();
let rerender: (() => void) | null = null;
// Chaves recolhidas (máquina e projeto). Lidas uma vez; gravadas a cada abrir/fechar.
let collapsed: Set<string> | null = null;
// Com busca, abrir e fechar vale só para esta busca: fechados aqui, esquecidos quando o texto muda.
const searchClosed = new Set<string>();
let lastQ = "";
let searching = false;
// Listas com "mostrar mais" aberto (p:<wsId> nos projetos, l:<wsId> nas tarefas da ~). Só nesta página.
const expanded = new Set<string>();
// Máquinas com pastas ociosas ("sem tarefas") expandidas. Só nesta página: por padrão ficam recolhidas.
const idleOpen = new Set<string>();
// Toque longo em curso numa linha: a repintura espera, como no arrasto.
let pressing = false;
// Mensagens de máquina fora do ar já anunciadas pela região viva (live.ts).
let announced: ReadonlySet<string> = new Set();

// O que os cliques leem na hora do clique, não na construção. A repintura por linha mantém o nó (e o clique que
// ele guarda) enquanto o que se vê nele não muda; o que não se vê (a posição na lista, o comando, o título
// manual, a ordem das máquinas) tem de vir da lista mais nova, e não da de quando a linha foi feita.
const live = { machines: [] as Machine[], views: [] as WorkspaceView[], tree: [] as TreeMachine[] };
let liveActions!: Actions;

// A tarefa de agora (visão, sessão e posição dela na pasta), ou null se já saiu da lista.
function taskNow(wsId: string, sid: string): { v: WorkspaceView; s: Session; j: number } | null {
  const v = live.views.find((x) => x.workspace.id === wsId);
  const j = v ? v.sessions.findIndex((x) => x.id === sid) : -1;
  return v && j >= 0 ? { v, s: v.sessions[j], j } : null;
}

const TREE_LABEL: Partial<Record<MenuMode, string>> = { project: "Projetos e tarefas", machine: "Máquinas, projetos e tarefas" };
const LIST_LABEL: Partial<Record<MenuMode, string>> = { recent: "Tarefas recentes", unread: "Tarefas não lidas" };

type Meta = "none" | "machine" | "place";

interface Ctx {
  machines: Machine[];
  tree: TreeMachine[];
  active: Tab | null;
  onWall: Set<string>;
  now: number;
  q: string;
  seen: Seen;
  list: ListState;
}

// localStorage pode não existir ou estar bloqueado: aí o recolhimento vale só nesta página.
function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function collapsedSet(): Set<string> {
  if (collapsed === null) {
    const st = browserStorage();
    collapsed = st ? loadCollapsed(st) : new Set();
  }
  return collapsed;
}

function isOpen(key: string): boolean {
  return searching ? !searchClosed.has(key) : !collapsedSet().has(key);
}

// Abre ou fecha uma máquina ou um projeto e repinta. Sem busca, grava.
function toggle(key: string): void {
  if (searching) {
    if (searchClosed.has(key)) searchClosed.delete(key);
    else searchClosed.add(key);
  } else {
    // Parte do que está gravado agora e muda só esta chave: outra aba do navegador pode ter recolhido outra.
    const closing = !collapsedSet().has(key);
    const st = browserStorage();
    collapsed = setCollapsed(st ? loadCollapsed(st) : collapsedSet(), key, closing);
    if (st) saveCollapsed(st, collapsed);
  }
  rerender?.();
}

// Repinta só o que mudou (morph.ts): a lista nova é montada fora do documento e cada linha é comparada com a da
// tela; sem mudança não há nenhuma operação no DOM, e com uma linha mudada só ela é trocada. Repintar a cada 2 s
// o menu inteiro desfaria um toque em andamento, o foco e o tabindex que anda.
// onWall: chaves "ws/sid" das tarefas nos quadros do Mural (ganham o glifo do Mural).
// O tempo ("5 min") muda sozinho: a linha cujo texto mudou é a que se troca, a cada minuto.
export function renderSidebar(
  l: Layout,
  machines: Machine[],
  views: WorkspaceView[],
  active: Tab | null,
  a: Actions,
  onWall: Set<string> = new Set(),
  menu: MenuView = { mode: "machine", q: "", seen: null, list: "loaded" },
): void {
  const now = Date.now();
  if (menu.q !== lastQ) {
    lastQ = menu.q;
    searchClosed.clear();
  }
  // Os cliques leem daqui, sempre: vale também quando a repintura abaixo não acontece.
  liveActions = a;
  live.machines = machines;
  live.views = views;
  rerender = () => renderSidebar(l, machines, views, active, a, onWall, menu);
  // Arrastando para reordenar ou segurando uma linha, a lista fica como está; a próxima repintura
  // (soltar, cancelar ou o polling) atualiza.
  if (isReordering() || pressing) return;

  searching = normalize(menu.q.trim()) !== "";
  const before = focusState(l.wsList);
  const beforeFoot = footState(l.sideFoot);
  const tree = buildTree(machines, views);
  live.tree = tree;
  const ctx: Ctx = { machines, tree, active, onWall, now, q: menu.q, seen: menu.seen, list: menu.list };
  setAttr(l.wsList, "data-mode", menu.mode);
  // Até a primeira listagem chegar (ou falhar) a lista está carregando: o leitor de tela espera por ela.
  setAttr(l.wsList, "aria-busy", menu.list === "loading" ? "true" : null);
  morphList(l.wsList, listParts(ctx, views, menu.mode));
  // Árvore: o contêiner é o #ws-list. Lista (Recentes, Não lidas): o papel está no <ul>, e vazia não tem.
  const label = TREE_LABEL[menu.mode] ?? null;
  setAttr(l.wsList, "role", label === null ? null : "tree");
  setAttr(l.wsList, "aria-label", label);
  morphList(l.sideFoot, footerParts(views, a));
  setStop(l.wsList);
  // Quem usa o teclado continua no mesmo controle, ou na linha que ocupa o lugar dele quando ele sumiu (tarefa
  // encerrada, projeto fechado). Com o nó mantido o foco nem saiu. O pé do menu segue a mesma regra.
  restoreFocus(l.wsList, before);
  restoreFootFocus(l.sideFoot, beforeFoot);
  announceOffline(l.menuAlert, ctx, views);
}

// Escreve o atributo só se mudou (ou o tira): atribuir o mesmo valor ainda conta como mutação do DOM.
function setAttr(el: HTMLElement, name: string, value: string | null): void {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

// Máquina ou projeto fora do ar vira uma mensagem na região viva do layout, que não é refeita a cada
// repintura (as linhas do menu são): o leitor de tela ouve cada erro uma vez, não a cada poucos segundos.
function announceOffline(region: HTMLElement, ctx: Ctx, views: WorkspaceView[]): void {
  const msgs = ctx.tree.filter((m) => m.error !== "").map((m) => `${m.alias}: ${machineIssue(m.error).text}`);
  for (const v of views) {
    const machineError = ctx.tree.find((m) => m.alias === v.workspace.alias)?.error ?? "";
    if (v.error !== "" && v.error !== machineError) msgs.push(`${v.workspace.label}: ${machineIssue(v.error).text}`);
  }
  const r = freshMessages(announced, msgs);
  announced = r.seen;
  if (r.text !== "") region.textContent = r.text;
  else if (msgs.length === 0 && region.textContent !== "") region.textContent = "";
}

function listParts(ctx: Ctx, views: WorkspaceView[], mode: MenuMode): HTMLElement[] {
  if (mode === "recent" || mode === "unread") {
    const list = mode === "recent" ? recentList(views, ctx.q, ctx.seen) : unreadList(views, ctx.q, ctx.seen);
    if (list.length === 0) return [note(emptyNote(mode, ctx.list, ctx.q))];
    // Lista plana, sem arrasto: a ordem é a do tempo.
    return [
      asBox(
        h(
          "ul",
          {
            cls: "ses-list flat",
            // Dentro de um option o ⋯ não é alcançável pelo leitor de tela: o teclado dele é Shift+F10 na linha.
            attrs: { role: "listbox", "aria-label": LIST_LABEL[mode] ?? "Tarefas", "aria-description": "Shift+F10 abre as ações da tarefa" },
          },
          ...list.map((t) => taskItem(ctx, t, "place", false, null)),
        ),
        `flat:${mode}`,
      ),
    ];
  }
  return mode === "machine" ? machineParts(ctx, views) : projectParts(ctx, views);
}

// Atributos de uma linha navegável. level null: item de lista (option); número: item de árvore (treeitem).
// tabindex -1: a parada de Tab é escolhida depois de cada repintura (setStop).
function rowAttrs(fk: string, level: number | null, extra: Record<string, string> = {}): Record<string, string> {
  return level === null
    ? { role: "option", tabindex: "-1", "data-fk": fk, ...extra }
    : { role: "treeitem", "aria-level": String(level), tabindex: "-1", "data-fk": fk, ...extra };
}

// Aviso na lista. Com level (árvore) é uma linha que as setas alcançam, para o leitor de tela ler;
// sem level (listas planas) é só texto.
function note(text: string, level?: number, fk = "note", cls = "ws-empty list-note"): HTMLElement {
  return h("p", { cls, text, ...(level !== undefined ? { attrs: rowAttrs(fk, level) } : {}) });
}

interface OfflineAction {
  label: string;
  fk: string;
  busy?: boolean;
  run: () => void;
}

// Linha de máquina ou projeto fora do ar. Com ação ("Confiar…" em servidor novo ou "Reconectar" em máquina
// fora do ar), a linha toda e o botão acionam a ação (Enter na linha faz o mesmo).
function offlineLine(text: string, level: number, fk: string, action?: OfflineAction): HTMLElement {
  return h(
    "div",
    {
      cls: action ? "ws-offline can-trust" : "ws-offline",
      attrs: rowAttrs(fk, level),
      on: action && !action.busy ? { click: action.run } : {},
    },
    stateIcon("offline"),
    h("span", { cls: "msg warn", text }),
    action
      ? h("button", {
          cls: "btn small ws-trust",
          text: action.label,
          attrs: {
            type: "button",
            tabindex: "-1",
            "data-fk": action.fk,
            ...(action.busy ? { "aria-disabled": "true" } : {}),
          },
        })
      : null,
  );
}

// A linha de uma máquina fora do ar: o erro do motor vira o texto do teste de endereço (forms.machineIssue),
// com "Confiar…" em servidor novo ou "Reconectar" nas demais falhas. alias vai no texto só no Por projeto.
function machineLine(ctx: Ctx, m: TreeMachine, level: number, withAlias: boolean): HTMLElement {
  const issue = machineIssue(m.error);
  if (issue.trust) {
    return offlineLine(withAlias ? `${m.alias}: ${issue.text}` : issue.text, level, `off:${m.alias}`, {
      label: "Confiar…",
      fk: `off:${m.alias}:trust`,
      run: () => liveActions.trustMachine(m.alias),
    });
  }
  const known = ctx.machines.some((x) => x.alias === m.alias);
  const reconnecting = liveActions.isReconnecting?.(m.alias) === true;
  return offlineLine(
    withAlias ? `${m.alias}: ${issue.text}` : issue.text,
    level,
    `off:${m.alias}`,
    known
      ? {
          label: reconnecting ? "Reconectando…" : "Reconectar",
          fk: `off:${m.alias}:reconnect`,
          busy: reconnecting,
          run: () => liveActions.reconnectMachine(m.alias),
        }
      : undefined,
  );
}

// Por projeto: uma linha por projeto, a máquina em cinza ao lado. Os projetos de cada máquina ficam num
// contêiner próprio, sem cabeçalho, para o arrasto reordenar só dentro da máquina. As tarefas da ~ vão
// para a seção "Tarefas", no fim.
function projectParts(ctx: Ctx, views: WorkspaceView[]): HTMLElement[] {
  const { projects, loose } = projectList(ctx.machines, views, ctx.q, ctx.seen);
  const parts: HTMLElement[] = [];
  // Máquina fora do ar: uma linha no topo; os projetos dela continuam embaixo, com o ⋯ alcançável.
  for (const m of ctx.tree) if (m.error) parts.push(machineLine(ctx, m, 1, true));
  const groups = new Map<string, ProjectGroup[]>();
  for (const p of projects) groups.set(p.machine, [...(groups.get(p.machine) ?? []), p]);
  for (const [alias, ps] of groups) {
    const error = ctx.tree.find((m) => m.alias === alias)?.error ?? "";
    parts.push(asBox(h("div", { cls: "proj-group", attrs: { "data-machine": alias } }, ...ps.map((p) => projectBlock(ctx, p, true, error, 1))), `pg:${alias}`));
  }
  if (loose.length > 0) {
    // As tarefas da ~ ficam no nível 1, num grupo com nome. O título é só o rótulo visível: dentro de uma
    // árvore não cabe título (heading), e o nome já vem do grupo, então o leitor de tela não o repete.
    parts.push(
      asBox(
        h(
          "div",
          { cls: "loose-sec", attrs: { role: "group", "aria-label": "Tarefas" } },
          h("div", { cls: "sec-title", text: "Tarefas", attrs: { "aria-hidden": "true" } }),
          ...looseLists(ctx, loose, "machine", 1),
        ),
        "loose",
      ),
    );
  }
  if (projects.length === 0 && loose.length === 0) parts.push(note(emptyNote("project", ctx.list, ctx.q), 1, "note:none"));
  return parts;
}

// Por máquina: a árvore máquina > projeto > tarefa, com as linhas novas. Com busca, máquina sem nada some.
function machineParts(ctx: Ctx, views: WorkspaceView[]): HTMLElement[] {
  const { projects, loose } = projectList(ctx.machines, views, ctx.q, ctx.seen);
  const parts: HTMLElement[] = [];
  for (const m of ctx.tree) {
    const projs = projects.filter((p) => p.machine === m.alias);
    const ls = loose.filter((t) => t.machine === m.alias);
    const ext = externalFor(ctx, m.alias);
    if (searching && projs.length === 0 && ls.length === 0 && ext.length === 0) continue;
    parts.push(machineBlock(ctx, m, projs, ls, ext));
  }
  if (parts.length === 0) parts.push(note(emptyNote("machine", ctx.list, ctx.q), 1, "note:none"));
  return parts;
}

function externalFor(ctx: Ctx, alias: string): ExternalTmux[] {
  const m = ctx.machines.find((x) => x.alias === alias);
  if (!m?.external || m.external.length === 0) return [];
  if (!searching) return m.external;
  return m.external.filter((e) => matches(ctx.q, e.name, e.command, e.path, alias));
}

function externalGroup(ctx: Ctx, alias: string, list: ExternalTmux[]): HTMLElement {
  const items = list.map((ext) => {
    const tab = makeExternalTab(alias, ext.name);
    const current = ctx.active !== null && isExternalTab(ctx.active) && externalAlias(ctx.active) === alias && ctx.active.sid === ext.name;
    const sub = [ext.command, ext.path ? ext.path.split("/").filter(Boolean).pop() ?? ext.path : ""].filter(Boolean).join(" · ");
    const name = [ext.name, "tmux externo", sub].filter(Boolean).join(", ");
    return h(
      "li",
      { cls: "ses-item", attrs: { role: "none" } },
      h(
        "div",
        {
          cls: current ? "ses-row ext-row current" : "ses-row ext-row",
          attrs: {
            ...rowAttrs(`ext:${alias}/${ext.name}`, 2, { "aria-label": name }),
            ...(current ? { "aria-current": "true" } : {}),
          },
        },
        h(
          "div",
          {
            cls: "ses-main",
            attrs: { title: [ext.name, ext.command, ext.path].filter(Boolean).join(" · ") },
            on: { click: () => liveActions.openSession(tab, true) },
          },
          stateIcon("shell"),
          h(
            "span",
            { cls: "ses-text" },
            h("span", { cls: "ses-name" }, h("span", { cls: "ses-title", text: ext.name })),
            sub !== "" ? h("span", { cls: "ses-meta", text: sub }) : null,
          ),
        ),
      ),
    );
  });
  return asBox(
    h(
      "div",
      { cls: "tree-ext", attrs: { role: "group", "aria-label": `tmux externo em ${alias}` } },
      h("div", { cls: "loose-label ext-label", text: `tmux (${list.length})`, attrs: { "aria-hidden": "true" } }),
      h("ul", { cls: "ses-list", attrs: { role: "none" } }, ...items),
    ),
    `me:${alias}`,
  );
}

// Tarefas da ~, uma lista por pasta: o arrasto de tarefa só reordena dentro da mesma pasta.
// level: nível das tarefas na árvore (1 no Por projeto, 2 dentro da máquina).
function looseLists(ctx: Ctx, items: TaskItem[], meta: Meta, level: number): HTMLElement[] {
  const byView = new Map<string, TaskItem[]>();
  for (const t of items) byView.set(t.view.workspace.id, [...(byView.get(t.view.workspace.id) ?? []), t]);
  return [...byView].map(([wsId, ts]) => taskList(ctx, `l:${wsId}`, ts, meta, level, false));
}

// ▾ aberto, ▸ fechado (a mesma seta, girada).
function caret(open: boolean): HTMLElement {
  const c = glyph(ICON_CHEVRON, open ? "tree-caret" : "tree-caret shut");
  c.setAttribute("aria-hidden", "true");
  return c;
}

// O número de tarefas esperando você, numa pílula âmbar, na máquina e no projeto fechados (um ponto sozinho
// não diz se é uma ou nove). O nome acessível é a frase inteira ("2 tarefas esperando você").
function waitPill(n: number): HTMLElement {
  const text = waitText(n);
  return h("span", { cls: "wait-badge", text: waitBadge(n), attrs: { role: "img", "aria-label": text, title: text } });
}

// Botão de ação da linha (+ e ⋯). No PC aparece com o mouse em cima ou com o foco do teclado na linha.
// Fora do Tab (tabindex -1): pelo teclado o ⋯ abre com Shift+F10 na linha; o mouse e o toque clicam nele.
// hidden: o botão fica fora da árvore de acessibilidade (dentro de um option, onde o leitor de tela não o alcança).
function rowBtn(cls: string, icon: string, label: string, fk: string, onClick: () => void, hidden = false, busy = false): HTMLButtonElement {
  const b = h("button", {
    cls: `row-btn ${cls}`,
    attrs: {
      type: "button",
      tabindex: "-1",
      "aria-label": label,
      title: label,
      "data-fk": fk,
      ...(hidden ? { "aria-hidden": "true" } : {}),
      ...(busy ? { "aria-disabled": "true" } : {}),
    },
    on: busy ? {} : { click: onClick },
  });
  b.append(glyph(icon, "row-ico"));
  return b;
}

// Alça ⠿ (só ela começa o arrasto para reordenar). Some com busca e no toque (CSS).
function grip(level: "machine" | "folder" | "task", key: string): HTMLElement {
  const g = h("span", { cls: "grip", attrs: { "data-level": level, "data-key": key, "aria-hidden": "true" } });
  g.innerHTML = ICON_GRIP;
  return g;
}

// ⋯ do projeto: Subir e Descer contam entre todos os projetos da máquina, não só os da busca. Lê a lista de agora
// (live), não a da construção da linha.
function folderMenu(wsId: string): void {
  const v = live.views.find((x) => x.workspace.id === wsId);
  if (!v) return;
  const m = live.tree.find((x) => x.folders.some((f) => f.view.workspace.id === wsId));
  const folders = m ? m.folders.map((f) => f.view) : [v];
  openWorkspaceMenu(folders, Math.max(0, folders.findIndex((x) => x.workspace.id === wsId)), liveActions);
}

// Uma máquina (Por máquina): ▾/▸ e nome, o número de tarefas esperando você quando fechada, + (adicionar
// projeto nela), ⋯ e ⠿; aberta, o erro, os projetos e as tarefas da ~.
function machineBlock(ctx: Ctx, m: TreeMachine, projs: ProjectGroup[], loose: TaskItem[], ext: ExternalTmux[]): HTMLElement {
  const key = machineKey(m.alias);
  const open = isOpen(key);
  // Posição na lista de máquinas (-1: máquina que só existe pelas pastas; não tem como mover).
  const mi = ctx.machines.findIndex((x) => x.alias === m.alias);
  const reconnecting = liveActions.isReconnecting?.(m.alias) === true;
  const waiting = projs.reduce((n, p) => n + p.waitingCount, 0) + countWaiting(loose);
  // A linha é o treeitem e o foco do teclado. O nome é fixo; só o aria-expanded muda ao abrir e fechar.
  const head = h(
    "div",
    {
      cls: `ws-head tree-machine-head${m.error !== "" || reconnecting ? " has-issue" : ""}`,
      attrs: rowAttrs(`m:${m.alias}`, 1, {
        "aria-expanded": String(open),
        "aria-label": m.alias,
        // O que a máquina contém é o grupo dela: o treeitem é dono dele, mesmo o grupo sendo irmão no DOM.
        ...(open ? { "aria-owns": groupId(`m:${m.alias}`) } : {}),
        ...(!open && waiting > 0 ? { "aria-description": waitText(waiting) } : {}),
      }),
    },
    h(
      "div",
      { cls: "tree-name", on: { click: () => toggle(key) } },
      caret(open),
      h("span", { cls: "machine-name", text: m.alias }),
      projs.length > 0 ? h("span", { cls: "machine-count", text: String(projs.length), attrs: { "aria-hidden": "true" } }) : null,
      !open && waiting > 0 ? waitPill(waiting) : null,
    ),
    mi >= 0
      ? rowBtn(
          "row-reconnect",
          ICON_RECONNECT,
          reconnecting ? `Reconectando ${m.alias}…` : `Reconectar ${m.alias}`,
          `mr:${m.alias}`,
          () => liveActions.reconnectMachine(m.alias),
          false,
          reconnecting,
        )
      : null,
    rowBtn("row-add", ICON_FOLDER_PLUS, `Adicionar projeto em ${m.alias}`, `ma:${m.alias}`, () => liveActions.pickFolder(m.alias)),
    rowBtn("row-more", ICON_MORE, `Ações da máquina ${m.alias}`, `mm:${m.alias}`, () => openMachineMenu(live.machines, m.alias, liveActions)),
    mi >= 0 && !searching ? grip("machine", m.alias) : null,
  );

  let body: HTMLElement | null = null;
  if (open) {
    const parts: HTMLElement[] = [];
    if (m.error) parts.push(machineLine(ctx, m, 2, false));
    if (projs.length > 0) {
      const activeProjs = projs.filter((p) => p.tasks.length > 0 || (p.view.error !== "" && p.view.error !== m.error));
      const idleProjs = projs.filter((p) => p.tasks.length === 0 && (p.view.error === "" || p.view.error === m.error));
      const collapseIdle = !searching && m.error === "" && idleProjs.length >= 2;
      const idleShown = !collapseIdle || idleOpen.has(m.alias);
      const folderNodes: HTMLElement[] = [];
      if (collapseIdle) {
        for (const p of activeProjs) folderNodes.push(projectBlock(ctx, p, false, m.error, 2));
        folderNodes.push(idleToggleRow(m.alias, idleProjs.length, idleShown));
        for (const p of idleProjs) {
          const el = projectBlock(ctx, p, false, m.error, 3);
          el.hidden = !idleShown;
          folderNodes.push(el);
        }
      } else {
        for (const p of projs) folderNodes.push(projectBlock(ctx, p, false, m.error, 2));
      }
      parts.push(asBox(h("div", { cls: "tree-folders" }, ...folderNodes), `mf:${m.alias}`));
    } else if (!m.error && loose.length === 0 && ext.length === 0 && !searching) parts.push(note("sem projetos", 2, `note:np:${m.alias}`, "ws-empty"));
    if (loose.length > 0 && !m.error) {
      parts.push(
        asBox(
          h(
            "div",
            { cls: "tree-loose" },
            projs.length > 0 ? h("div", { cls: "loose-label", text: HOME_LABEL, attrs: { "aria-hidden": "true" } }) : null,
            ...looseLists(ctx, loose, "none", 2),
          ),
          `ml:${m.alias}`,
        ),
      );
    }
    if (ext.length > 0 && !m.error) {
      parts.push(externalGroup(ctx, m.alias, ext));
    }
    body = asBox(h("div", { cls: "tree-body", attrs: { role: "group", id: groupId(`m:${m.alias}`) } }, ...parts), `mb:${m.alias}`);
  }
  return asBox(h("div", { cls: "tree-machine" }, head, body), `m:${m.alias}`);
}

function idleToggleRow(alias: string, count: number, open: boolean): HTMLElement {
  const text = `${count} sem tarefas`;
  return h(
    "div",
    {
      cls: "ws-head tree-folder-head proj-row idle-toggle",
      attrs: rowAttrs(`idle:${alias}`, 2, {
        "aria-expanded": String(open),
        "aria-label": `${text} em ${alias}`,
      }),
    },
    h(
      "div",
      {
        cls: "proj-main",
        on: {
          click: () => {
            if (idleOpen.has(alias)) idleOpen.delete(alias);
            else idleOpen.add(alias);
            rerender?.();
          },
        },
      },
      caret(open),
      h("span", { cls: "proj-name", text }),
    ),
  );
}

// Um projeto: ▾/▸, nome, a máquina em cinza (Por projeto) e, fechado, o número (pílula âmbar) de tarefas
// esperando você; + cria uma tarefa nele; ⋯ e ⠿. Aberto: as tarefas, com "mostrar mais" depois de SHOW_FIRST.
// machineError: o erro da máquina; o do projeto igual a ele não se repete.
// level: nível da linha do projeto na árvore (1 no Por projeto, 2 dentro da máquina).
function projectBlock(ctx: Ctx, p: ProjectGroup, showMachine: boolean, machineError: string, level: number): HTMLElement {
  const v = p.view;
  const ws = v.workspace;
  const key = folderKey(ws.id);
  const ownError = v.error !== "" && v.error !== machineError ? v.error : "";
  const expandable = ownError !== "" || (machineError === "" && p.tasks.length > 0);
  const canStart = !expandable && ownError === "" && machineError === "";
  const open = expandable && isOpen(key);
  const startTask = (): void => {
    const cur = live.views.find((x) => x.workspace.id === ws.id)?.workspace ?? ws;
    void act(liveActions, () => newTerminal(cur, liveActions, true), undefined, `ws/${ws.id}`);
  };
  const chooseStart = (): void => {
    const cur = live.views.find((x) => x.workspace.id === ws.id)?.workspace ?? ws;
    openStartTaskMenu(cur, liveActions, true);
  };
  // Só há grupo de tarefas quando o projeto está aberto, sem erro e com tarefas (o treeitem é dono dele).
  const hasTasks = open && ownError === "" && machineError === "" && p.tasks.length > 0;
  // A linha é o treeitem e o foco do teclado. O nome é fixo (projeto e máquina); só o aria-expanded muda.
  const head = h(
    "div",
    {
      cls: `ws-head tree-folder-head proj-row${canStart ? " idle" : ""}`,
      attrs: rowAttrs(`p:${ws.id}`, level, {
        ...(expandable ? { "aria-expanded": String(open) } : {}),
        "aria-label": showMachine ? `${ws.label} ${p.machine}` : ws.label,
        ...(hasTasks ? { "aria-owns": groupId(`p:${ws.id}`) } : {}),
        ...(!open && p.waiting ? { "aria-description": waitText(p.waitingCount) } : {}),
      }),
    },
    h(
      "div",
      { cls: "proj-main", on: expandable ? { click: () => toggle(key) } : canStart ? { click: chooseStart } : {} },
      expandable ? caret(open) : null,
      h("span", { cls: "proj-name", text: ws.label }),
      showMachine ? h("span", { cls: "proj-machine", text: p.machine }) : null,
      !open && p.waiting ? waitPill(p.waitingCount) : null,
    ),
    // A chave "ws/<id>" trava o +: um toque em curso não cria outra tarefa.
    rowBtn("row-add", ICON_PLUS, `Nova tarefa em ${ws.label}`, `pa:${ws.id}`, startTask),
    rowBtn("row-more", ICON_MORE, `Ações do projeto ${ws.label}`, `pm:${ws.id}`, () => folderMenu(ws.id)),
    searching ? null : grip("folder", ws.id),
  );

  let body: HTMLElement | null = null;
  if (open) {
    if (ownError) body = offlineLine(machineIssue(ownError).text, level + 1, `off:p:${ws.id}`);
    else if (machineError !== "") body = null; // máquina fora do ar: as tarefas não se sabem
    else if (p.tasks.length > 0) body = taskList(ctx, `p:${ws.id}`, p.tasks, "none", level + 1, true);
    // Projeto sem tarefas: só a linha dele (o + cria a primeira).
  }
  return asBox(h("div", { cls: "tree-folder" }, head, body), `pf:${ws.id}`);
}

// Lista de tarefas de um projeto (ou da ~): até SHOW_FIRST e "mostrar mais"; com busca, todas.
// A tarefa aberta nunca some atrás do "mostrar mais" (cutList fixa ela). level: nível das tarefas.
// grouped: filhas de um projeto (role=group); as da ~ são irmãs do que está em volta (sem papel).
function taskList(ctx: Ctx, group: string, tasks: TaskItem[], meta: Meta, level: number, grouped: boolean): HTMLElement {
  const pin = ctx.active ? tasks.findIndex((t) => t.view.workspace.id === ctx.active?.wsId && t.session.id === ctx.active?.sid) : -1;
  const wide = searching || expanded.has(group);
  const cut = cutList(tasks, false, pin);
  const items = (wide ? tasks : cut.shown).map((t) => taskItem(ctx, t, meta, !searching, level));
  if (!wide && cut.more > 0) items.push(moreItem(group, `mostrar mais (${cut.more})`, level));
  else if (!searching && wide && cut.more > 0) items.push(moreItem(group, "mostrar menos", level));
  return asBox(h("ul", { cls: "ses-list", attrs: grouped ? { role: "group", id: groupId(group) } : { role: "none" } }, ...items), `l:${group}`);
}

// id do grupo de filhos de uma máquina ("m:<alias>") ou de um projeto ("p:<id>"), para o aria-owns do treeitem.
const groupId = (key: string): string => `g-${key}`;

// "mostrar mais/menos" é uma linha da árvore (as setas chegam nela), no nível das tarefas.
function moreItem(group: string, text: string, level: number): HTMLElement {
  return h(
    "li",
    { cls: "more-item", attrs: { role: "none" } },
    h("div", {
      cls: "more-btn",
      text,
      // O nome é o texto da linha (mostrar mais ou menos): ele muda, então o estado também vai em aria-expanded.
      attrs: rowAttrs(`more:${group}`, level, { "aria-expanded": String(expanded.has(group)) }),
      on: {
        click: () => {
          if (expanded.has(group)) expanded.delete(group);
          else expanded.add(group);
          rerender?.();
        },
      },
    }),
  );
}

// Linha de tarefa: estado, título (até 2 linhas) com o glifo do Mural, o tempo à direita e, em cinza,
// o lugar (projeto · máquina, ou só a máquina) e o agente quando não é o shell padrão.
// A linha da tarefa na tela ganha fundo, a barra no acento e aria-current.
// level: nível na árvore (treeitem); null: item de lista (option), em Recentes e Não lidas.
function taskItem(ctx: Ctx, t: TaskItem, meta: Meta, draggable: boolean, level: number | null): HTMLElement {
  const v = t.view;
  const s: Session = t.session;
  const wsId = v.workspace.id;
  const state = asIconState(s.state);
  // Os cliques leem a tarefa de agora (taskNow): a linha pode ser a de uma pintura anterior.
  const open = (): void => {
    const cur = taskNow(wsId, s.id);
    if (!cur) return;
    if (asIconState(cur.s.state) === "interrupted") openInterruptedDialog(cur.v, cur.s, liveActions);
    else liveActions.openSession({ wsId, sid: s.id }, true);
  };
  const current = ctx.active !== null && ctx.active.wsId === wsId && ctx.active.sid === s.id;
  const place = meta === "place" ? `${t.project} · ${t.machine}` : meta === "machine" ? t.machine : "";
  // Sem título, o rótulo já é o título da linha: o agente não se repete embaixo.
  const agent = s.title !== "" ? agentLabel(s) : "";
  const metaText = [place, agent].filter((x) => x !== "").join(" · ");
  const time = relTime(s.activity, ctx.now);
  const cls = ["ses-row", state === "working" ? "working" : "", current ? "current" : ""].filter(Boolean).join(" ");
  const title = s.title !== "" ? s.title : s.label;
  const onWall = ctx.onWall.has(t.key);
  // O nome da linha (o ⋯ dentro dela não entra): título, estado, Mural, lugar e tempo.
  const name = [title, iconFor(state).label, onWall ? "no Mural" : "", metaText, time].filter((x) => x !== "").join(", ");
  const row = h(
    "div",
    {
      cls,
      attrs: {
        ...rowAttrs(`t:${t.key}`, level, { "aria-label": name, ...(level === null ? { "aria-selected": String(current) } : {}) }),
        "data-ws": wsId,
        "data-sid": s.id,
        "data-state": state, // "waiting" ganha a barra âmbar (styles.css)
        ...(current ? { "aria-current": "true" } : {}),
      },
    },
    h(
      "div",
      { cls: "ses-main", attrs: { title: taskHint(s.title, s.label) }, on: { click: open } },
      stateIcon(state),
      h(
        "span",
        { cls: "ses-text" },
        h("span", { cls: "ses-name" }, h("span", { cls: "ses-title", text: title }), onWall ? wallMark() : null),
        metaText !== "" ? h("span", { cls: "ses-meta", text: metaText }) : null,
      ),
      // Sempre na linha, vazio sem medida: com mouse ele guarda a coluna que o ⋯ e a alça cobrem (styles.css).
      h("span", { cls: "ses-time", text: time }),
    ),
    rowBtn("row-more", ICON_MORE, `Ações da tarefa ${sessionTitle(v, s)}`, `tm:${t.key}`, () => {
      const cur = taskNow(wsId, s.id);
      if (cur) openSessionMenu(cur.v, cur.j, cur.s, liveActions);
    }, level === null),
    draggable ? grip("task", t.key) : null,
  );
  return h("li", { cls: "ses-item", attrs: { role: "none" } }, row);
}

function wallMark(): HTMLElement {
  const g = glyph(ICON_WALL, "wall-mark");
  g.setAttribute("role", "img");
  g.setAttribute("aria-label", "No Mural");
  g.title = "No Mural";
  return g;
}

// Toque longo (400 ms) numa linha abre o ⋯ dela. O gesto é o de gesture.ts: mexer o dedo antes dos
// 400 ms é rolagem e cancela. Depois de abrir, o soltar do dedo não abre a tarefa: o clique que vier
// sem um novo toque é engolido. blocked(): o arrasto para o Mural está valendo (ele usa o mesmo toque).
let guardUntil = 0;
export function wireRowPress(list: HTMLElement, blocked: () => boolean): void {
  document.addEventListener(
    "pointerdown",
    () => {
      guardUntil = 0;
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      if (Date.now() >= guardUntil) return;
      guardUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  wireGesture<HTMLButtonElement>([list], {
    pick(e) {
      if (e.pointerType !== "touch" || blocked()) return null;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || t.closest(".row-btn, .grip, .more-btn")) return null;
      const row = t.closest<HTMLElement>(".ses-row, .tree-folder-head, .tree-machine-head");
      const more = row?.querySelector<HTMLButtonElement>(":scope > .row-more") ?? null;
      if (!row || !more || !list.contains(row)) return null;
      pressing = true;
      return { data: more, node: row };
    },
    begin(more) {
      try {
        navigator.vibrate?.(12);
      } catch {
        // sem vibração
      }
      more.click();
      guardUntil = Date.now() + 1000;
    },
    track() {},
    drop() {},
    end() {},
    settle() {
      pressing = false;
    },
  });
}

// Roda uma ação do pé: erro fica no pé; sucesso recarrega a lista. key trava o item até terminar.
async function act(a: Actions, fn: () => Promise<unknown>, after?: () => void, key?: string): Promise<void> {
  if (key !== undefined) {
    if (busy.has(key)) return;
    busy.add(key);
  }
  footErr = "";
  rerender?.();
  try {
    await fn();
    after?.();
    a.refresh();
  } catch (e) {
    footErr = errorText(e);
  } finally {
    if (key !== undefined) busy.delete(key);
    rerender?.();
  }
}

// Mover uma linha da árvore: erro vai para o pé; sucesso recarrega a lista.
export function runMove(a: Actions, fn: () => Promise<unknown>): Promise<void> {
  return act(a, fn);
}

function footerParts(views: WorkspaceView[], a: Actions): HTMLElement[] {
  const parts: HTMLElement[] = [archivedBlock(views, a)];
  if (footErr) parts.push(h("p", { cls: "msg danger line", text: footErr, attrs: { role: "alert" } }));
  return parts;
}

function archivedBlock(views: WorkspaceView[], a: Actions): HTMLElement {
  const archToggle = h(
    "button",
    {
      cls: "arch-toggle",
      attrs: { type: "button", "aria-expanded": String(archivedOpen), "data-fk": "arch" },
      on: {
        click: () => {
          archivedOpen = !archivedOpen;
          rerender?.();
        },
      },
    },
    caret(archivedOpen),
    h("span", { text: `Arquivadas (${archivedCount(views)})` }),
  );
  if (!archivedOpen) return h("div", { cls: "arch" }, archToggle);

  const rows = views.flatMap((v) => v.archived.map((s) => archivedRow(v, s, a)));
  return h(
    "div",
    { cls: "arch" },
    archToggle,
    rows.length > 0 ? h("div", { cls: "arch-list" }, ...rows) : h("p", { cls: "ws-empty", text: "Nenhuma tarefa arquivada." }),
  );
}

function archivedRow(v: WorkspaceView, s: Session, a: Actions): HTMLElement {
  const wsId = v.workspace.id;
  const key = `${wsId}/${s.id}`;
  const isHome = v.workspace.dir === "~" || v.workspace.label === "~";
  const place = isHome ? `${HOME_LABEL} (${v.workspace.alias})` : `${v.workspace.label} (${v.workspace.alias})`;
  const label = s.title !== "" ? `${s.title} · ${place}` : `${place} · ${s.label}`;
  const off = busy.has(key);
  return h(
    "div",
    { cls: "arch-row" },
    h("span", { cls: "arch-label", text: label }),
    // Ação em curso: aria-disabled em vez de disabled, para o botão não perder o foco (o pé é repintado).
    h("button", {
      cls: "btn small",
      text: "Reabrir",
      attrs: { type: "button", "data-fk": `ar:${key}:r`, ...(off ? { "aria-disabled": "true" } : {}) },
      on: {
        click: () => void act(a, () => sessionAction(wsId, s.id, "reopen"), () => a.openSession({ wsId, sid: s.id }, true), key),
      },
    }),
    h("button", {
      cls: "btn small danger",
      text: "Excluir",
      attrs: { type: "button", "data-fk": `ar:${key}:x`, ...(off ? { "aria-disabled": "true" } : {}) },
      on: {
        click: () => {
          if (busy.has(key)) return;
          void (async () => {
            const ok = await confirmDialog(`Excluir “${clip(label, 60)}”?`, "O registro da tarefa será apagado e não volta.", { danger: true, ok: "Excluir tarefa" });
            if (ok) void act(a, () => sessionAction(wsId, s.id, "end"), undefined, key);
          })();
        },
      },
    }),
  );
}
