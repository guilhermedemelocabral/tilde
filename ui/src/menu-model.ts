// Modelo puro do menu lateral estilo ZCode: modos, busca, tempo relativo e tarefas não lidas.
// Sem DOM e sem estado de módulo (testes no node); o desenho do menu fica em outro arquivo.
import type { Machine, Session, WorkspaceView } from "./api";
import { buildTree, hiddenFolder } from "./tree";

export type MenuMode = "project" | "machine" | "recent" | "unread";

// Quantas tarefas de um projeto aberto ficam à vista antes do "mostrar mais".
export const SHOW_FIRST = 5;

// Nome da pasta de início (~) no menu: ela nunca aparece como pasta.
export const HOME_LABEL = "início";

const MODE_KEY = "tilde.menuMode";
const SEEN_KEY = "tilde.seen";
const MODES: readonly MenuMode[] = ["machine", "project", "recent", "unread"];

// --- tempo e busca ---

// Tempo desde `iso` (RFC 3339) até `nowMs`: "agora", "5 min", "3h", "2d". Vazio ou ilegível: "".
// Horário no futuro (relógios fora de passo): "agora".
export function relTime(iso: string, nowMs: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const sec = Math.floor((nowMs - t) / 1000);
  if (sec < 60) return "agora";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

// Sem acento e em minúsculas: "Animação" vira "animacao".
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// A busca q (sem acento, sem caixa, sem espaço nas pontas) casa se estiver dentro de algum campo.
// Busca vazia casa tudo.
export function matches(q: string, ...fields: string[]): boolean {
  const needle = normalize(q.trim());
  if (needle === "") return true;
  return fields.some((f) => normalize(f).includes(needle));
}

// O desfecho da primeira listagem: carregando, chegou ou falhou. Uma listagem que chegou vale para sempre (uma
// falha depois não volta o menu a "carregando"); antes dela, o primeiro pedido que falhou tira o "carregando".
export type ListState = "loading" | "loaded" | "failed";

export function firstListState(listed: boolean, failed: boolean): ListState {
  if (listed) return "loaded";
  return failed ? "failed" : "loading";
}

// O aviso da lista do menu sem nenhuma linha. Antes da primeira listagem não se sabe se há projetos, e "Nenhum
// projeto ainda." seria falso: carregando (o menu fica com aria-busy). Se ela falhou, a lista diz que não carregou;
// a faixa de erro em cima diz por quê e tenta de novo. Depois, o vazio de cada modo, ou "Nenhum resultado" com a
// busca.
const LOADING: Record<MenuMode, string> = {
  project: "Carregando projetos…",
  machine: "Carregando máquinas…",
  recent: "Carregando tarefas…",
  unread: "Carregando tarefas…",
};
const FAILED: Record<MenuMode, string> = {
  project: "Não consegui carregar os projetos.",
  machine: "Não consegui carregar as máquinas.",
  recent: "Não consegui carregar as tarefas.",
  unread: "Não consegui carregar as tarefas.",
};
const EMPTY: Record<MenuMode, string> = {
  project: "Nenhum projeto ainda.",
  machine: "Nenhuma máquina.",
  recent: "Nenhuma tarefa",
  unread: "Nada novo",
};

export function emptyNote(mode: MenuMode, list: ListState, q: string): string {
  if (list === "loading") return LOADING[mode];
  if (list === "failed") return FAILED[mode];
  if (normalize(q.trim()) !== "") return `Nenhum resultado para “${q.trim()}”`;
  return EMPTY[mode];
}

// --- tarefas ---

export const taskKey = (wsId: string, sid: string): string => `${wsId}/${sid}`;

// Nome do agente na linha da tarefa. O shell padrão (lançador sem comando: cmd "", rótulo "shell",
// "shell 2"...) não mostra nada; gravar um harness grava o cmd dele (motor, SetHarness).
export function agentLabel(s: Session): string {
  return s.cmd === "" ? "" : s.label;
}

// "mostrar mais": fechado, as SHOW_FIRST primeiras e quantas ficam escondidas; aberto, todas.
// pin: posição de um item que não pode sumir (a tarefa aberta). Se cai depois do corte, entra logo
// depois das primeiras, na ordem da lista, e não conta como escondido.
export function cutList<T>(items: T[], open: boolean, pin = -1): { shown: T[]; more: number } {
  if (open || items.length <= SHOW_FIRST) return { shown: items, more: 0 };
  const shown = items.slice(0, SHOW_FIRST);
  if (pin >= SHOW_FIRST && pin < items.length) shown.push(items[pin]);
  return { shown, more: items.length - shown.length };
}

export interface TaskItem {
  view: WorkspaceView;
  index: number; // posição da pasta em views
  session: Session;
  key: string; // taskKey(wsId, sid)
  machine: string; // alias
  project: string; // rótulo da pasta, ou "início" para a ~
  activityMs: number; // NaN sem medida
  waiting: boolean;
  unread: boolean;
}

export interface ProjectGroup {
  view: WorkspaceView;
  machine: string;
  tasks: TaskItem[];
  // Alguma das tarefas do grupo espera você (as que a busca deixou).
  waiting: boolean;
  // Quantas esperam: o número da linha fechada (um ponto não diz se é uma ou nove).
  waitingCount: number;
}

// activity visto por tarefa (wsId/sid -> RFC 3339). null: este aparelho nunca gravou.
export type Seen = Record<string, string> | null;

// Não lida: a tarefa espera você; ou tem atividade e o aparelho ainda não viu até ela. Aparelho que
// nunca gravou (seen nulo) tem tudo por lido, menos o que espera. Sem medida de atividade: lida.
export function isUnread(s: Session, key: string, seen: Seen): boolean {
  if (s.state === "waiting") return true;
  if (seen === null || s.activity === "") return false;
  const last = seen[key];
  if (typeof last !== "string") return true;
  const act = Date.parse(s.activity);
  if (Number.isNaN(act)) return false;
  // Visto ilegível não prova que viu: conta como não lida (abrir a tarefa regrava o valor).
  const was = Date.parse(last);
  return Number.isNaN(was) || was < act;
}

function taskItem(view: WorkspaceView, index: number, session: Session, seen: Seen): TaskItem {
  const key = taskKey(view.workspace.id, session.id);
  return {
    view,
    index,
    session,
    key,
    machine: view.workspace.alias,
    project: hiddenFolder(view) ? HOME_LABEL : view.workspace.label,
    activityMs: Date.parse(session.activity),
    waiting: session.state === "waiting",
    unread: isUnread(session, key, seen),
  };
}

function viewTasks(view: WorkspaceView, index: number, seen: Seen): TaskItem[] {
  return view.sessions.map((s) => taskItem(view, index, s, seen));
}

// Tarefas que esperam você, numa lista de tarefas.
export function countWaiting(tasks: TaskItem[]): number {
  return tasks.reduce((n, t) => (t.waiting ? n + 1 : n), 0);
}

// O número de "esperando você": vazio sem espera; de 1 a 99 o próprio número; acima disso "99+" (cabe no círculo).
export function waitBadge(n: number): string {
  if (!Number.isInteger(n) || n <= 0) return "";
  return n > 99 ? "99+" : String(n);
}

// O nome acessível do número ("2 tarefas esperando você"); vazio sem espera.
export function waitText(n: number): string {
  if (!Number.isInteger(n) || n <= 0) return "";
  return n === 1 ? "1 tarefa esperando você" : `${n} tarefas esperando você`;
}

// Projetos (pastas) na ordem do menu e, à parte, as tarefas da pasta de início (~), que ficam numa
// seção "Tarefas" no fim. Máquinas na ordem de `machines`, as que não estão nela depois, na ordem em
// que aparecem; pastas por workspace.order. Máquina com erro lista o que a vista tiver.
// Busca q: o projeto casa pelo rótulo ou pela máquina e então fica inteiro; senão ficam as tarefas
// que casam pelo título ou pelo rótulo do agente, e sem nenhuma o projeto some. Para as tarefas da ~
// o "projeto" é "início" mais a máquina.
export function projectList(machines: Machine[], views: WorkspaceView[], q: string, seen: Seen): { projects: ProjectGroup[]; loose: TaskItem[] } {
  const projects: ProjectGroup[] = [];
  const loose: TaskItem[] = [];
  const searching = normalize(q.trim()) !== "";
  const pick = (tasks: TaskItem[], projectMatches: boolean) =>
    projectMatches ? tasks : tasks.filter((t) => matches(q, t.session.title, t.session.label));

  for (const m of buildTree(machines, views)) {
    for (const f of m.folders) {
      const tasks = viewTasks(f.view, f.index, seen);
      const whole = matches(q, f.view.workspace.label, m.alias);
      const shown = pick(tasks, whole);
      if (searching && !whole && shown.length === 0) continue;
      const waitingCount = countWaiting(shown);
      projects.push({ view: f.view, machine: m.alias, tasks: shown, waiting: waitingCount > 0, waitingCount });
    }
    for (const f of m.loose) {
      loose.push(...pick(viewTasks(f.view, f.index, seen), matches(q, HOME_LABEL, m.alias)));
    }
  }
  return { projects, loose };
}

// Todas as tarefas (a ~ também) da mais recente para a mais antiga. Sem medida de atividade vão para o
// fim, e atividade igual mantém a ordem da lista (views, depois as tarefas de cada pasta).
// Busca q: título, rótulo do agente, projeto ou máquina.
export function recentList(views: WorkspaceView[], q: string, seen: Seen): TaskItem[] {
  const all = views.flatMap((v, i) => viewTasks(v, i, seen));
  const found = all.filter((t) => matches(q, t.session.title, t.session.label, t.project, t.machine));
  const measured = found.filter((t) => !Number.isNaN(t.activityMs)).sort((a, b) => b.activityMs - a.activityMs);
  return [...measured, ...found.filter((t) => Number.isNaN(t.activityMs))];
}

// As não lidas (esperando você, ou com atividade que o aparelho não viu), na ordem de recentList.
export function unreadList(views: WorkspaceView[], q: string, seen: Seen): TaskItem[] {
  return recentList(views, q, seen).filter((t) => t.unread);
}

// --- o que o aparelho guarda ---

// Modo salvo; sem valor, valor desconhecido ou storage quebrado: "machine" (agrupado por máquina/remote).
export function loadMode(storage: Storage): MenuMode {
  try {
    const raw = storage.getItem(MODE_KEY);
    return MODES.find((m) => m === raw) ?? "machine";
  } catch {
    return "machine";
  }
}

export function saveMode(storage: Storage, m: MenuMode): void {
  try {
    storage.setItem(MODE_KEY, m);
  } catch {
    // Armazenamento bloqueado ou cheio: o modo vale só nesta página.
  }
}

// activity visto, gravado. null: nunca gravou, ou o que há não é legível (storage quebrado, JSON
// inválido, não é um objeto). Valores que não são texto são descartados.
export function loadSeen(storage: Storage): Seen {
  try {
    const raw = storage.getItem(SEEN_KEY);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return null;
  }
}

export function saveSeen(storage: Storage, s: Record<string, string>): void {
  try {
    storage.setItem(SEEN_KEY, JSON.stringify(s));
  } catch {
    // Armazenamento bloqueado ou cheio: o visto vale só nesta página.
  }
}

// Cópia de seen com a tarefa vista até `activity`; a original não muda.
// Nunca volta atrás: um polling atrasado traz activity mais antiga, e trocar por ela faria a tarefa
// parecer não lida. Vale o instante (Date.parse), não o texto. activity ilegível não apaga uma vista
// legível; vista ilegível é trocada.
export function markSeen(seen: Record<string, string>, key: string, activity: string): Record<string, string> {
  return later(seen[key], activity) ? { ...seen, [key]: activity } : { ...seen };
}

// A regra do markSeen: activity troca a vista prev (undefined: nunca vista).
function later(prev: string | undefined, activity: string): boolean {
  if (prev === undefined) return true;
  const was = Date.parse(prev);
  const now = Date.parse(activity);
  return Number.isNaN(was) || (!Number.isNaN(now) && now > was);
}

// O que esta aba viu (mine) junto com o que está gravado (stored, que outra aba do mesmo navegador pode ter
// gravado depois que esta leu). Na mesma tarefa vale o instante mais tarde (markSeen). As entradas não mudam.
export function mergeSeen(stored: Seen, mine: Seen): Seen {
  if (stored === null) return mine === null ? null : { ...mine };
  const out = { ...stored };
  for (const [k, v] of Object.entries(mine ?? {})) if (later(out[k], v)) out[k] = v;
  return out;
}

// --- largura do menu (§2.7) ---

export const MENU_W_MIN = 240;
export const MENU_W_MAX = 420;
export const MENU_W_STEP = 16; // setas ←/→ na alça
const MENU_W_KEY = "tilde.menuWidth";

// Sem largura salva: 320 px em telas a partir de 1600 px, 240 nas menores.
export function defaultMenuWidth(viewportW: number): number {
  return viewportW >= 1600 ? 320 : MENU_W_MIN;
}

// Inteiro entre 240 e 420. NaN vira o mínimo.
export function clampMenuWidth(w: number): number {
  if (Number.isNaN(w)) return MENU_W_MIN;
  return Math.min(MENU_W_MAX, Math.max(MENU_W_MIN, Math.round(w)));
}

// Largura salva (presa na faixa); null sem valor, valor ilegível ou storage quebrado.
export function loadMenuWidth(storage: Storage): number | null {
  try {
    const raw = storage.getItem(MENU_W_KEY);
    if (raw === null) return null;
    const n = Number(raw);
    return raw.trim() === "" || Number.isNaN(n) ? null : clampMenuWidth(n);
  } catch {
    return null;
  }
}

export function saveMenuWidth(storage: Storage, w: number): void {
  try {
    storage.setItem(MENU_W_KEY, String(clampMenuWidth(w)));
  } catch {
    // Armazenamento bloqueado ou cheio: a largura vale só nesta página.
  }
}

// Primeira vez no aparelho: tudo como lido (key -> activity de cada tarefa com atividade medida).
export function seedSeen(views: WorkspaceView[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of views) {
    for (const s of v.sessions) {
      if (s.activity !== "") out[taskKey(v.workspace.id, s.id)] = s.activity;
    }
  }
  return out;
}
