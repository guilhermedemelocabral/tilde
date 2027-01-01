// Barra de harness em cima do terminal: um botão por lançador com comando. Tocar digita o comando
// na sessão aberta e grava o harness nela. Com um agente rodando a barra recolhe para um chip
// "<agente> rodando ▸", e o ▸ a abre (spec §7). Funções puras (harnessLaunchers, harnessInput, atPrompt,
// runningAgent, harnessView, chipToggle) e a barra (createHarnessBar).
import type { Launcher, Session, SessionState } from "./api";
import { h } from "./dom";
import { taskKey } from "./menu-model";

// Só os lançadores com comando, na ordem da lista (shell puro não entra).
export function harnessLaunchers(ls: Launcher[]): Launcher[] {
  return ls.filter((l) => l.cmd.trim() !== "");
}

// Ctrl+U limpa a linha antes do comando; Enter executa.
export function harnessInput(cmd: string): string {
  return "\x15" + cmd + "\r";
}

// Só no prompt do shell a digitação vai para um lugar seguro; em outro estado há programa rodando.
export function atPrompt(state: SessionState): boolean {
  return state === "shell";
}

// Depois de digitar o harness, a listagem pode ainda mostrar "shell" (sondagem de 2 s): até uma
// listagem nova confirmar um programa, ou passarem 10 s, a sessão não conta como pronta.
export const SENT_GUARD_MS = 10_000;

// Guarda ativa? sentAt: quando o harness foi digitado; listedAt: quando a listagem atual foi pedida.
export function guardActive(sentAt: number, state: SessionState | null, listedAt: number, now: number): boolean {
  if (now - sentAt >= SENT_GUARD_MS) return false;
  if (state !== null && listedAt > sentAt && state !== "shell") return false;
  return true;
}

// Sessão pronta para receber um harness sem confirmação: estado de prompt e sem guarda ativa.
export function promptReady(state: SessionState, sentAt: number | null, listedAt: number, now: number): boolean {
  if (sentAt !== null && guardActive(sentAt, state, listedAt, now)) return false;
  return atPrompt(state);
}

// O agente que roda na tarefa: trabalhando ou esperando você, com um comando que não é o shell padrão (cmd vazio
// ou só de espaços, como em harnessLaunchers). O estado vem do motor, que conta como shell bash, zsh, sh, fish e
// dash (motor/internal/status); um agente digitado à mão num shell padrão tem cmd vazio e não vira chip.
// O nome é o do lançador daquele comando ("claude", não o rótulo numerado "claude 2"); sem lançador com esse
// comando (renomeado ou apagado), o rótulo da tarefa. null: a barra fica inteira.
export function runningAgent(s: Session | null, launchers: Launcher[]): string | null {
  if (s === null || s.cmd.trim() === "") return null;
  if (s.state !== "working" && s.state !== "waiting") return null;
  return launchers.find((l) => l.cmd === s.cmd)?.name ?? s.label;
}

// bar: a barra inteira (rótulo e lançadores). chip: só o chip "<agente> rodando ▸". open: o chip com a barra ao
// lado. openFor: a tarefa (wsId/sid) em que o ▸ foi tocado; vale enquanto o agente roda nela, e é esquecido
// quando ele para ou a tela troca de tarefa (a volta recolhe de novo).
export type HarnessShape = "bar" | "chip" | "open";

export interface HarnessView {
  shape: HarnessShape;
  agent: string | null;
  openFor: string | null;
}

export function harnessView(s: Session | null, launchers: Launcher[], openFor: string | null): HarnessView {
  const agent = runningAgent(s, launchers);
  if (s === null || agent === null) return { shape: "bar", agent: null, openFor: null };
  const key = taskKey(s.workspaceId, s.id);
  if (openFor === key) return { shape: "open", agent, openFor };
  return { shape: "chip", agent, openFor: null };
}

// O toque no chip: recolhido, abre nesta tarefa; aberto, recolhe. Devolve o openFor novo.
export function chipToggle(v: HarnessView, s: Session | null): string | null {
  if (v.shape !== "chip" || s === null) return null;
  return taskKey(s.workspaceId, s.id);
}

// Texto de estado dentro do chip: diferencia agente rodando de agente bloqueado esperando você.
export function chipStatusText(state: SessionState | null | undefined): string {
  return state === "waiting" ? "esperando você" : "rodando";
}

// O chip vai sumir (barra inteira) com o foco nele: o foco tem de ir para outro lugar, senão cai no body.
export function chipDropsFocus(shape: HarnessShape, chipFocused: boolean): boolean {
  return chipFocused && shape === "bar";
}

export interface HarnessBar {
  el: HTMLElement;
  render(launchers: Launcher[], session: Session | null, context?: string): void;
  setError(text: string): void;
}

let toolsSeq = 0;

// onFocusAway: o chip sumiu com o foco nele (o agente parou); quem chama devolve o foco ao terminal.
export function createHarnessBar(onPick: (l: Launcher) => void, onFocusAway: () => void = () => undefined): HarnessBar {
  const el = h("div", { cls: "harness-bar", attrs: { role: "toolbar", "aria-label": "Lançadores" } });
  // O chip fica sempre no DOM (escondido com a barra inteira): só o texto e o aria-expanded mudam, então o foco
  // continua nele depois do toque que abre ou fecha.
  const agentEl = h("span", { cls: "harness-chip-agent" });
  const stateEl = h("span", { cls: "harness-chip-state", text: "rodando" });
  const caret = h("span", { cls: "harness-chip-caret", attrs: { "aria-hidden": "true" } });
  const toolsId = `harness-tools-${++toolsSeq}`;
  const chip = h("button", {
    cls: "harness-chip",
    attrs: { type: "button", "aria-expanded": "false", "aria-controls": toolsId },
    on: { click: () => toggle() },
  }, agentEl, " ", stateEl, " ", caret);
  chip.hidden = true;
  // Rótulo e lançadores: refeitos só quando o que aparece neles muda (a barra repinta a cada volta do sondador,
  // e refazer o DOM a toda hora desfaria o toque em andamento).
  const tools = h("div", { cls: "harness-tools", attrs: { id: toolsId } });
  // Região viva: existe desde o começo e nunca sai do lugar; só o texto muda (e o hidden, que o mostra).
  const errEl = h("span", { cls: "msg danger", attrs: { role: "alert" } });
  errEl.hidden = true;
  // Contexto discreto à direita (máquina · pasta) para preencher a faixa sem ruído quando o chip recolhe.
  const ctxEl = h("span", { cls: "harness-ctx" });
  ctxEl.hidden = true;
  el.append(chip, tools, errEl, ctxEl);

  let key: string | null = null;
  let hasSession: boolean | null = null;
  let openFor: string | null = null;
  let last: { launchers: Launcher[]; session: Session | null } = { launchers: [], session: null };
  let view: HarnessView = { shape: "bar", agent: null, openFor: null };

  function paintTools(launchers: Launcher[], session: Session | null): void {
    const list = harnessLaunchers(launchers);
    const nextKey = JSON.stringify(list.map((l) => [l.name, l.cmd]));
    const nextHas = session !== null;
    if (nextKey === key && nextHas === hasSession) return;
    key = nextKey;
    hasSession = nextHas;
    const items: HTMLElement[] =
      list.length === 0
        ? [h("span", { cls: "harness-hint", text: "Nenhum lançador com comando. Cadastre em ⚙." })]
        : list.map((l) =>
            h("button", {
              cls: "key",
              text: l.name,
              attrs: {
                type: "button",
                title: l.cmd,
                "aria-label": `Rodar ${l.name} neste terminal`,
                ...(nextHas ? {} : { disabled: "" }),
              },
              on: { click: () => onPick(l) },
            }),
          );
    tools.replaceChildren(h("span", { cls: "harness-label", text: "Neste terminal:" }), ...items);
  }

  // Barra, chip ou chip aberto (harnessView). Escreve só o que mudou.
  function paintShape(): void {
    view = harnessView(last.session, harnessLaunchers(last.launchers), openFor);
    openFor = view.openFor;
    const open = view.shape === "open";
    const dropsFocus = chipDropsFocus(view.shape, chip.isConnected && document.activeElement === chip);
    if (chip.hidden !== (view.shape === "bar")) chip.hidden = view.shape === "bar";
    if (dropsFocus) onFocusAway();
    if (tools.hidden !== (view.shape === "chip")) tools.hidden = view.shape === "chip";
    if (view.agent === null) {
      chip.classList.remove("waiting");
      return;
    }
    if (agentEl.textContent !== view.agent) agentEl.textContent = view.agent;
    const statusText = chipStatusText(last.session?.state);
    if (stateEl.textContent !== statusText) stateEl.textContent = statusText;
    chip.classList.toggle("waiting", last.session?.state === "waiting");
    const mark = open ? "◂" : "▸";
    if (caret.textContent !== mark) caret.textContent = mark;
    if (chip.getAttribute("aria-expanded") !== String(open)) chip.setAttribute("aria-expanded", String(open));
    const hint = open ? "Esconder os lançadores" : "Mostrar os lançadores";
    if (chip.title !== hint) chip.title = hint;
  }

  function toggle(): void {
    openFor = chipToggle(view, last.session);
    paintShape();
  }

  return {
    el,
    render(launchers, session, context = "") {
      last = { launchers, session };
      paintTools(launchers, session);
      paintShape();
      if (ctxEl.textContent !== context) ctxEl.textContent = context;
      if (ctxEl.hidden !== (context === "")) ctxEl.hidden = context === "";
    },
    setError(text) {
      errEl.textContent = text;
      errEl.hidden = text === "";
    },
  };
}
