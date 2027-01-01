// Quick Switcher (Ctrl+Shift+K / Alt+K): troca rápida entre tarefas, sessões tmux externas, projetos e ações.
// As funções switcherItems e filterSwitcher são puras (testadas no node).
import type { Machine, WorkspaceView } from "./api";
import { h } from "./dom";
import { glyph, ICON_SEARCH, stateIcon, type SessionState as IconState } from "./icons";
import { openDialog } from "./layout";
import { matches } from "./menu-model";
import { makeExternalTab, type Tab } from "./state";
import { asIconState, sessionTitle } from "./view";

export type SwitcherAction =
  | { kind: "tab"; tab: Tab }
  | { kind: "external"; tab: Tab }
  | { kind: "project"; wsId: string }
  | { kind: "wall" }
  | { kind: "new-task" }
  | { kind: "settings" }
  | { kind: "shortcuts" };

export type SwitcherGroup = "waiting" | "task" | "external" | "project" | "action";

export interface SwitcherItem {
  id: string;
  group: SwitcherGroup;
  label: string;
  sub: string;
  machine: string;
  shortcut?: string;
  state?: IconState;
  action: SwitcherAction;
}

const GROUP_LABEL: Record<SwitcherGroup, string> = {
  waiting: "Esperando você",
  task: "Tarefas",
  external: "tmux externo",
  project: "Projetos (nova tarefa)",
  action: "Ações",
};

// Ordem: (1) waiting, (2) demais tarefas abertas/ativas, (3) sessões tmux externas,
// (4) projetos cadastrados (abre nova tarefa), (5) ações (Mural, Nova tarefa, Configurações).
export function switcherItems(machines: Machine[], views: WorkspaceView[], wallOk: boolean): SwitcherItem[] {
  const waiting: SwitcherItem[] = [];
  const tasks: SwitcherItem[] = [];
  const external: SwitcherItem[] = [];
  const projects: SwitcherItem[] = [];
  const actions: SwitcherItem[] = [];

  for (const v of views) {
    const alias = v.workspace.alias;
    const wsId = v.workspace.id;
    const wsLabel = v.workspace.label;
    for (const s of v.sessions) {
      const state = v.error ? "offline" : asIconState(s.state);
      const item: SwitcherItem = {
        id: `t:${wsId}/${s.id}`,
        group: state === "waiting" ? "waiting" : "task",
        label: sessionTitle(v, s),
        sub: wsLabel,
        machine: alias,
        state,
        action: { kind: "tab", tab: { wsId, sid: s.id } },
      };
      if (state === "waiting") waiting.push(item);
      else tasks.push(item);
    }
    projects.push({
      id: `p:${wsId}`,
      group: "project",
      label: wsLabel,
      sub: v.workspace.dir,
      machine: alias,
      action: { kind: "project", wsId },
    });
  }

  for (const m of machines) {
    if (!m.external || m.external.length === 0) continue;
    for (const ext of m.external) {
      const detail = [ext.command, ext.path].filter((x) => x !== "").join(" · ");
      external.push({
        id: `ext:${m.alias}/${ext.name}`,
        group: "external",
        label: ext.name,
        sub: detail || "tmux",
        machine: m.alias,
        state: m.error ? "offline" : "shell",
        action: { kind: "external", tab: makeExternalTab(m.alias, ext.name) },
      });
    }
  }

  if (wallOk) {
    actions.push({
      id: "act:wall",
      group: "action",
      label: "Mural",
      sub: "Alternar visão em grade",
      machine: "",
      shortcut: "Alt+M",
      action: { kind: "wall" },
    });
  }
  actions.push(
    {
      id: "act:new-task",
      group: "action",
      label: "Nova tarefa",
      sub: "Escolher projeto",
      machine: "",
      shortcut: "Alt+N",
      action: { kind: "new-task" },
    },
    {
      id: "act:settings",
      group: "action",
      label: "Configurações",
      sub: "Máquinas, lançadores e tela",
      machine: "",
      action: { kind: "settings" },
    },
    {
      id: "act:shortcuts",
      group: "action",
      label: "Atalhos de teclado",
      sub: "Lista completa",
      machine: "",
      shortcut: "?",
      action: { kind: "shortcuts" },
    },
  );

  return [...waiting, ...tasks, ...external, ...projects, ...actions];
}

// Filtra por label, sub e máquina sem diferenciar maiúscula nem acento.
export function filterSwitcher(items: SwitcherItem[], q: string): SwitcherItem[] {
  if (q.trim() === "") return items;
  return items.filter((item) => matches(q, item.label, item.sub, item.machine));
}

export interface QuickSwitcherOpts {
  machines: Machine[];
  views: WorkspaceView[];
  wallOk: boolean;
  active?: Tab | null;
  onSelect(action: SwitcherAction): void;
}

export function openQuickSwitcher(opts: QuickSwitcherOpts): HTMLDialogElement {
  const all = switcherItems(opts.machines, opts.views, opts.wallOk);
  let filtered: SwitcherItem[] = all;
  let active = filtered.length > 0 ? 0 : -1;

  const input = h("input", {
    attrs: {
      type: "text",
      role: "combobox",
      "aria-label": "Ir para tarefa, tmux, projeto ou ação",
      "aria-autocomplete": "list",
      "aria-expanded": "true",
      "aria-controls": "qs-list",
      placeholder: "Buscar tarefa, tmux, projeto ou ação…",
      autocomplete: "off",
      spellcheck: "false",
      autocapitalize: "off",
      autofocus: "",
    },
  });
  const empty = h("p", { cls: "nt-empty", attrs: { role: "status", hidden: "" } });
  const scroller = h("div", { cls: "nt-scroll qs-scroll", attrs: { role: "group" } });
  const syncFade = (): void => {
    const over = scroller.scrollHeight > scroller.clientHeight + 4;
    scroller.classList.toggle("fade-t", over && scroller.scrollTop > 4);
    scroller.classList.toggle("fade-b", over && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4);
  };
  scroller.addEventListener("scroll", syncFade, { passive: true });
  const list = h("div", { cls: "nt-list", attrs: { id: "qs-list", role: "listbox", "aria-label": "Resultados" } }, scroller);
  const escBtn = h("button", { cls: "qs-esc-btn", attrs: { type: "button", "aria-label": "Fechar troca rápida", title: "Fechar (Esc)" } }, h("kbd", { cls: "qs-kbd", text: "Esc" }));
  const closeBtn = h("button", { cls: "btn qs-close-touch", text: "Fechar", attrs: { type: "button" } });

  const dialog = openDialog(
    h(
      "div",
      { cls: "cfg nt qs" },
      h("h2", { cls: "sr-only", text: "Troca rápida" }),
      h(
        "div",
        { cls: "qs-head" },
        glyph(ICON_SEARCH, "qs-search-ic"),
        input,
        escBtn,
      ),
      empty,
      list,
      h(
        "div",
        { cls: "row-actions qs-foot" },
        h("span", { cls: "qs-hint", text: "↑↓ navegar · Enter abrir · Esc fechar" }),
        closeBtn,
      ),
    ),
    "ask",
  );
  dialog.classList.add("mid");
  escBtn.addEventListener("click", () => dialog.close());
  closeBtn.addEventListener("click", () => dialog.close());

  const setActive = (i: number, scroll: boolean): void => {
    active = i;
    scroller.querySelectorAll<HTMLElement>(".nt-opt").forEach((el, k) => {
      el.classList.toggle("active", k === i);
      el.setAttribute("aria-selected", String(k === i));
      if (k === i && scroll) el.scrollIntoView({ block: "nearest" });
    });
    if (i >= 0) input.setAttribute("aria-activedescendant", `qs-o-${i}`);
    else input.removeAttribute("aria-activedescendant");
  };

  const run = (i: number): void => {
    const item = filtered[i];
    if (!item) return;
    dialog.close();
    opts.onSelect(item.action);
  };

  const isActiveTab = (item: SwitcherItem): boolean => {
    const cur = opts.active;
    if (!cur) return false;
    if (item.action.kind !== "tab" && item.action.kind !== "external") return false;
    return item.action.tab.wsId === cur.wsId && item.action.tab.sid === cur.sid;
  };

  const groupKindLabel = (item: SwitcherItem): string => {
    if (item.group === "external") return "tmux externo";
    if (item.group === "project") return "nova tarefa";
    if (item.group === "action") return "ação";
    return "";
  };

  const render = (): void => {
    filtered = filterSwitcher(all, input.value);
    const groups: HTMLElement[] = [];
    let lastGroup: SwitcherGroup | null = null;
    let curGroupEl: HTMLElement | null = null;
    filtered.forEach((item, i) => {
      if (item.group !== lastGroup || !curGroupEl) {
        lastGroup = item.group;
        const headId = `qs-g-${item.group}`;
        curGroupEl = h(
          "div",
          { cls: "qs-group", attrs: { role: "group", "aria-labelledby": headId } },
          h("div", { cls: "nt-group-head", text: GROUP_LABEL[item.group], attrs: { id: headId, role: "presentation" } }),
        );
        groups.push(curGroupEl);
      }
      const isOpen = isActiveTab(item);
      const aria = [item.label, groupKindLabel(item), item.sub, item.machine, item.shortcut ?? "", isOpen ? "aberta" : ""]
        .filter((x) => x !== "")
        .join(", ");
      const right = item.shortcut
        ? h("kbd", { cls: "qs-kbd", text: item.shortcut })
        : item.machine
          ? h("span", { cls: "nt-machine qs-right", text: item.machine })
          : null;
      curGroupEl.append(
        h(
          "div",
          {
            cls: "nt-opt qs-opt",
            attrs: { id: `qs-o-${i}`, role: "option", "aria-selected": "false", "aria-label": aria, ...(isOpen ? { "aria-current": "true" } : {}) },
            on: {
              click: () => run(i),
              mousemove: () => {
                if (i !== active) setActive(i, false);
              },
            },
          },
          h("span", { cls: "qs-ic-slot", attrs: { "aria-hidden": "true" } }, item.state ? stateIcon(item.state) : null),
          h("span", { cls: "nt-name", text: item.label }),
          isOpen ? h("span", { cls: "qs-open", text: "aberta" }) : null,
          item.sub ? h("span", { cls: "qs-sub", text: item.sub }) : null,
          right,
        ),
      );
    });
    scroller.replaceChildren(...groups);
    empty.hidden = filtered.length > 0;
    empty.textContent = filtered.length > 0 ? "" : `Nenhum resultado para “${input.value.trim()}”.`;
    setActive(filtered.length > 0 ? 0 : -1, false);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(syncFade);
    else syncFade();
  };

  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0) run(active);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length === 0) return;
      const next = e.key === "ArrowDown" ? (active + 1) % filtered.length : active <= 0 ? filtered.length - 1 : active - 1;
      setActive(next, true);
    }
  });

  render();
  input.focus();
  return dialog;
}
