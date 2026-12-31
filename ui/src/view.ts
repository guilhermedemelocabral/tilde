// Funções puras das telas de sessões: contagens, rótulos e passos dos seletores.
import { externalAlias, isExternalTab, type Tab, type UIState } from "./state";
import type { Machine, Session, WorkspaceView } from "./api";
import type { SessionState as IconState } from "./icons";

const ICON_STATES: readonly string[] = ["working", "waiting", "shell", "interrupted", "offline"];

// Estado vindo da API para o ícone: "" (arquivada) e valores desconhecidos viram offline.
export function asIconState(s: string): IconState {
  return ICON_STATES.includes(s) ? (s as IconState) : "offline";
}

export function archivedCount(views: WorkspaceView[]): number {
  return views.reduce((n, v) => n + v.archived.length, 0);
}

export interface TabInfo {
  title: string;
  state: IconState;
  machine: string; // alias da máquina da tarefa; "" quando a pasta dela não está na lista
}

// Título da sessão: o que o agente pôs no terminal; sem ele, pasta · rótulo.
export function sessionTitle(v: WorkspaceView, s: Session): string {
  return s.title !== "" ? s.title : `${v.workspace.label} · ${s.label}`;
}

// Título, ícone e máquina de uma aba. Sessão sem linha na lista (workspace offline) mostra o ícone de offline.
export function tabInfo(views: WorkspaceView[], t: Tab, machines: Machine[] = []): TabInfo {
  if (isExternalTab(t)) {
    const alias = externalAlias(t);
    const m = machines.find((x) => x.alias === alias);
    return { title: t.sid, state: m?.error ? "offline" : "shell", machine: alias };
  }
  const v = views.find((x) => x.workspace.id === t.wsId);
  if (!v) return { title: "Tarefa indisponível", state: "offline", machine: "" };
  const machine = v.workspace.alias;
  const s = v.sessions.find((x) => x.id === t.sid);
  if (!s) return { title: `${v.workspace.label} · tarefa`, state: "offline", machine };
  return { title: sessionTitle(v, s), state: v.error ? "offline" : asIconState(s.state), machine };
}

// Nome do campo de entrada do xterm (o leitor de tela lê "Terminal input", em inglês e igual em todo terminal).
export function terminalLabel(title: string): string {
  const t = title.trim();
  return t === "" ? "Terminal" : `Terminal: ${t}`;
}

// "título · máquina" (cabeçalho do quadro do Mural, barra do ampliado e rótulos); sem máquina, só o título.
export function withMachine(title: string, machine: string): string {
  return machine === "" ? title : `${title} · ${machine}`;
}

// Tarefas vivas no menu e quantas máquinas têm alguma. Arquivadas não contam.
export function taskCounts(views: WorkspaceView[]): { tasks: number; machines: number } {
  const withTasks = new Set<string>();
  let tasks = 0;
  for (const v of views) {
    if (v.sessions.length === 0) continue;
    tasks += v.sessions.length;
    withTasks.add(v.workspace.alias);
  }
  return { tasks, machines: withTasks.size };
}

// Texto da tela sem aba aberta. Sem máquinas, orienta a adicionar/importar; com tarefas, diz quantas e onde.
export function emptyStateText(tasks: number, machines: number, hasMachines = true): { title: string; body: string } {
  if (!hasMachines) {
    return { title: "Nenhuma máquina cadastrada", body: "Adicione uma máquina SSH ou importe do ~/.ssh/config para começar." };
  }
  const title = "Nenhuma tarefa aberta";
  if (tasks <= 0) return { title, body: "Toque em + para começar uma tarefa num projeto." };
  const t = tasks === 1 ? "1 tarefa" : `${tasks} tarefas`;
  const m = machines === 1 ? "1 máquina" : `${machines} máquinas`;
  return { title, body: `${t} em ${m}. Escolha uma no menu.` };
}

// A lista sem as tarefas escondidas (chave "wsId/sid"): a linha some do menu enquanto o arquivar espera a
// janela do Desfazer. Pasta sem tarefa escondida continua o mesmo objeto; sem nenhuma, a mesma lista.
export function hideTasks(views: WorkspaceView[], hidden: ReadonlySet<string>): WorkspaceView[] {
  if (hidden.size === 0) return views;
  return views.map((v) => {
    const keep = v.sessions.filter((s) => !hidden.has(`${v.workspace.id}/${s.id}`));
    return keep.length === v.sessions.length ? v : { ...v, sessions: keep };
  });
}

export function findSession(views: WorkspaceView[], t: Tab): { view: WorkspaceView; index: number } | null {
  const view = views.find((x) => x.workspace.id === t.wsId);
  if (!view) return null;
  const index = view.sessions.findIndex((x) => x.id === t.sid);
  return index >= 0 ? { view, index } : null;
}

// Contador de gerações: uma carga iniciada antes de uma mutação do usuário não pode aplicar seus dados depois.
export class Generation {
  private n = 0;
  bump(): void {
    this.n += 1;
  }
  mark(): number {
    return this.n;
  }
  isCurrent(mark: number): boolean {
    return mark === this.n;
  }
}

// Chave de repintura da faixa de abas: só muda quando abas, ativa, título, estado ou a aba Mural mudam.
// wall: null sem a aba Mural (fora da web larga); true/false com ela, conforme está na tela.
export function tabsKey(s: UIState, views: WorkspaceView[], wall: boolean | null = null, machines: Machine[] = []): string {
  return JSON.stringify({ active: s.active, tabs: s.tabs.map((t) => ({ ...t, ...tabInfo(views, t, machines) })), wall });
}

// Quem está na tela da faixa de abas: "wall" com o Mural, o id da aba ativa, ou "". O sufixo marca a lista ainda
// vazia: quando ela chega, os títulos mudam a largura das abas e a ativa precisa ser achada de novo.
export function activeTabKey(s: UIState, views: WorkspaceView[], wallShown: boolean): string {
  const t = s.tabs[s.active];
  const who = wallShown ? "wall" : t ? `${t.wsId}/${t.sid}` : "";
  return views.length > 0 ? who : `${who}|sem-lista`;
}

// scrollLeft que deixa um item (de itemLeft a itemRight, na medida da faixa inteira) dentro da faixa de largura
// width, rolando o mínimo. Item mais largo que a faixa: mostra o começo dele.
export function revealScroll(scrollLeft: number, width: number, itemLeft: number, itemRight: number): number {
  if (itemRight - itemLeft > width || itemLeft < scrollLeft) return Math.max(0, itemLeft);
  if (itemRight > scrollLeft + width) return Math.max(0, itemRight - width);
  return scrollLeft;
}

// A faixa de abas tem algo fora da vista (o esfumado das bordas só vale então). 4 px de folga: uma faixa que
// quase cabe (arredondamento do navegador) não esfuma a borda de uma aba que está inteira.
export function tabsOverflow(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth > clientWidth + 4;
}
