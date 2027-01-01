// Estado de interface que sobrevive a recarregar a página: abas e menu.
// Funções puras, exceto load/save, que recebem o Storage por parâmetro.

export type Tab = { wsId: string; sid: string };
export type UIState = { tabs: Tab[]; active: number; sidebarOpen: boolean; wall?: boolean }; // wall: a aba Mural está na tela

const KEY = "pier.ui";

// Abaixo desta largura o menu cobre a área principal; a partir dela empurra.
export const NARROW_PX = 600;

export function defaultSidebarOpen(width: number): boolean {
  return width >= NARROW_PX;
}

function defaults(sidebarOpen: boolean): UIState {
  return { tabs: [], active: -1, sidebarOpen };
}

function isTab(v: unknown): v is Tab {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.wsId === "string" && typeof o.sid === "string";
}

// sidebarDefault vale só quando não há estado salvo válido.
export function load(storage: Storage, sidebarDefault = true): UIState {
  let raw: string | null;
  try {
    raw = storage.getItem(KEY);
  } catch {
    return defaults(sidebarDefault);
  }
  if (raw === null) return defaults(sidebarDefault);

  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return defaults(sidebarDefault);
  }
  if (typeof v !== "object" || v === null) return defaults(sidebarDefault);

  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.tabs) || !o.tabs.every(isTab)) return defaults(sidebarDefault);
  if (typeof o.active !== "number" || typeof o.sidebarOpen !== "boolean") return defaults(sidebarDefault);

  const tabs = o.tabs as Tab[];
  let active = o.active;
  if (tabs.length === 0) {
    active = -1;
  } else if (!Number.isInteger(active) || active < 0 || active >= tabs.length) {
    active = 0;
  }
  return { tabs, active, sidebarOpen: o.sidebarOpen, ...(o.wall === true ? { wall: true } : {}) };
}

// A aba Mural existe em toda tela larga (a partir de NARROW_PX), na web e no APK com o Fold aberto. Só a
// largura decide. Era também a chave própria do motor (ownKey), primeiro como apelido de "isto é o APK" e depois
// como "a sondagem já respondeu"; um erro dela que não fosse o 404 deixava o Mural desligado, e a tela sem aba
// esperava até 3 s por uma resposta que não decidia mais nada.
export function wallAllowed(width: number): boolean {
  return width >= NARROW_PX;
}

// Tela inicial no PC: sem aba de tarefa aberta, com o Mural permitido e com tarefas já salvas nos
// quadros, a web abre no Mural. Sem tarefas no Mural, abrir 4 retângulos vazios esconderia tarefas
// esperando você ou a criação rápida. Vale só na carga (main.ts decide uma vez).
export function startOnWall(tabsLen: number, allowed: boolean, hasWallTasks = true): boolean {
  return tabsLen === 0 && allowed && hasWallTasks;
}

export function save(storage: Storage, s: UIState): void {
  try {
    storage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Armazenamento indisponível ou cheio: o estado segue só na memória.
  }
}

function sameTab(a: Tab, b: Tab): boolean {
  return a.wsId === b.wsId && a.sid === b.sid;
}

// Abre a sessão numa aba. Se ela já tem aba, só foca a existente.
export function openTab(s: UIState, t: Tab): UIState {
  const i = s.tabs.findIndex((x) => sameTab(x, t));
  if (i >= 0) return { ...s, active: i };
  const tabs = [...s.tabs, t];
  return { ...s, tabs, active: tabs.length - 1 };
}

// Fecha a aba i. Se a ativa for fechada, o foco vai para a vizinha à esquerda.
export function closeTab(s: UIState, i: number): UIState {
  if (!Number.isInteger(i) || i < 0 || i >= s.tabs.length) return s;
  const tabs = s.tabs.filter((_, j) => j !== i);
  if (tabs.length === 0) return { ...s, tabs, active: -1 };

  let active = s.active;
  if (i < s.active) {
    active = s.active - 1;
  } else if (i === s.active) {
    active = Math.max(i - 1, 0);
  }
  return { ...s, tabs, active };
}

// Reordena a aba from para o índice to, mantendo a mesma aba ativa.
export function moveTab(s: UIState, from: number, to: number): UIState {
  const n = s.tabs.length;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= n || to < 0 || to >= n || from === to) {
    return s;
  }
  const tabs = [...s.tabs];
  const [moved] = tabs.splice(from, 1);
  tabs.splice(to, 0, moved);
  let active = s.active;
  if (s.active === from) {
    active = to;
  } else if (from < s.active && to >= s.active) {
    active = s.active - 1;
  } else if (from > s.active && to <= s.active) {
    active = s.active + 1;
  }
  return { ...s, tabs, active };
}

// Remove abas de sessões que não estão mais vivas. alive usa a chave `${wsId}/${sid}`.
// Abas cujo workspace está em keepWorkspaces ficam (máquina offline: não sabemos o estado).
export function pruneTabs(s: UIState, alive: Set<string>, keepWorkspaces: Set<string> = new Set()): UIState {
  const activeTab = s.tabs[s.active];
  const tabs = s.tabs.filter((t) => keepsTab(t, alive, keepWorkspaces));
  if (tabs.length === 0) return { ...s, tabs, active: -1 };

  if (activeTab) {
    const i = tabs.findIndex((t) => sameTab(t, activeTab));
    if (i >= 0) return { ...s, tabs, active: i };
  }
  const fallback = Math.min(Math.max(s.active, 0), tabs.length - 1);
  return { ...s, tabs, active: fallback };
}

export const EXT_PREFIX = "ext:";

export function isExternalTab(t: Tab): boolean {
  return t.wsId.startsWith(EXT_PREFIX);
}

export function externalAlias(t: Tab): string {
  return t.wsId.slice(EXT_PREFIX.length);
}

export function makeExternalTab(alias: string, name: string): Tab {
  return { wsId: EXT_PREFIX + alias, sid: name };
}

// Forma mínima de Machine que a poda das abas externas precisa.
export interface MachineLike {
  alias: string;
  error: string;
  external?: { name: string }[];
}

// Forma mínima de WorkspaceView que a poda precisa.
export interface ViewLike {
  workspace: { id: string };
  sessions: { id: string; workspaceId: string }[];
  error: string;
}

// Regra de poda compartilhada (abas e quadros do mural). alive: sessões vivas, chave `${wsId}/${sid}`.
// keep: workspaces com erro (máquina offline: não sabemos o estado, então nada é apagado).
export interface PruneSets {
  alive: Set<string>;
  keep: Set<string>;
}

export function pruneSets(views: ViewLike[]): PruneSets {
  const alive = new Set<string>();
  const keep = new Set<string>();
  for (const v of views) {
    if (v.error) keep.add(v.workspace.id);
    for (const x of v.sessions) alive.add(`${x.workspaceId}/${x.id}`);
  }
  return { alive, keep };
}

// true quando a sessão da aba deve ficar: está viva ou o workspace dela está com erro.
export function keepsTab(t: Tab, alive: Set<string>, keepWorkspaces: Set<string>): boolean {
  return alive.has(`${t.wsId}/${t.sid}`) || keepWorkspaces.has(t.wsId);
}

// Poda as abas com base na lista de sessões. Máquina com erro mantém as abas dela.
// Abas externas (ext:<alias>) são preservadas enquanto a máquina existir em `machines` e estiver
// offline (error !== "") ou listar a sessão em `external`.
export function pruneFromViews(s: UIState, views: ViewLike[], machines: MachineLike[] = []): UIState {
  const { alive, keep } = pruneSets(views);
  for (const t of s.tabs) {
    if (!isExternalTab(t)) continue;
    const m = machines.find((x) => x.alias === externalAlias(t));
    if (!m) continue;
    if (m.error !== "" || m.external?.some((e) => e.name === t.sid)) {
      alive.add(`${t.wsId}/${t.sid}`);
    }
  }
  return pruneTabs(s, alive, keep);
}

// Igualdade de estado de interface: se a poda não mudou nada, a tela não precisa salvar nem repintar.
export function sameState(a: UIState, b: UIState): boolean {
  return (
    a.active === b.active &&
    a.sidebarOpen === b.sidebarOpen &&
    !!a.wall === !!b.wall &&
    a.tabs.length === b.tabs.length &&
    a.tabs.every((t, i) => sameTab(t, b.tabs[i]))
  );
}
