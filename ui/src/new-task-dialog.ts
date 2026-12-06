// "Nova tarefa": escolher o projeto onde a tarefa começa. Um campo de filtro, a lista de projetos com a
// máquina em cinza e, no fim, "Outra pasta…" (o navegador de pastas). As regras (ordem, filtro, item
// ativo) estão em new-task.ts. O foco fica no campo e a lista é um combobox: ↓/↑ mudam o item ativo,
// Enter escolhe, e o primeiro projeto já vem ativo.
import type { Machine, Workspace, WorkspaceView } from "./api";
import { errorText, h } from "./dom";
import { harnessLaunchers } from "./harness";
import { openDialog } from "./layout";
import { initialActive, projectChoices, stepActive } from "./new-task";
import { newTerminal, type Actions } from "./session-dialogs";

const OTHER_LABEL = "Outra pasta…";

export interface NewTaskOpts {
  wallTile?: number;
  title?: string;
}

// fromSidebar: no celular o menu lateral fecha depois (o + do cabeçalho do menu); o + da barra do topo
// passa false. pickFolder abre o navegador de pastas e chama onPicked com a pasta escolhida.
export function openNewTask(
  machines: Machine[],
  views: WorkspaceView[],
  a: Actions,
  pickFolder: (onPicked: (ws: Workspace) => Promise<void>) => void,
  fromSidebar: boolean,
  opts: NewTaskOpts = {},
): HTMLDialogElement {
  // Com mouse e teclado o foco começa no campo. No toque ele começa no título: o teclado do celular
  // abriria sozinho e cobriria a lista (o navegador de pastas faz o mesmo).
  const typing = globalThis.matchMedia("(hover: hover) and (pointer: fine)").matches;

  let selectedLauncher = "";
  const configured = harnessLaunchers(a.launchers());
  let launcherBar: HTMLElement | null = null;
  if (configured.length > 0) {
    const pills: HTMLButtonElement[] = [];
    const makePill = (label: string, value: string, hint?: string): HTMLButtonElement => {
      const btn = h("button", {
        cls: "btn small nt-pill",
        text: label,
        attrs: {
          type: "button",
          "aria-pressed": String(value === selectedLauncher),
          ...(hint ? { title: hint } : {}),
        },
        on: {
          click: () => {
            selectedLauncher = value;
            for (const p of pills) p.setAttribute("aria-pressed", String(p.dataset.launcher === value));
            if (typing) input.focus({ preventScroll: true });
          },
        },
      });
      btn.dataset.launcher = value;
      pills.push(btn);
      return btn;
    };
    launcherBar = h(
      "div",
      { cls: "nt-launchers", attrs: { role: "group", "aria-label": "Iniciar com" } },
      h("span", { cls: "nt-launchers-label", text: "Iniciar com" }),
      makePill("Terminal", ""),
      ...configured.map((l) => makePill(l.name, l.name, l.cmd)),
    );
  }

  const input = h("input", {
    attrs: {
      type: "text",
      role: "combobox",
      "aria-label": "Filtrar projetos",
      "aria-autocomplete": "list",
      "aria-expanded": "true",
      "aria-controls": "nt-list",
      placeholder: "Filtrar projetos",
      autocomplete: "off",
      spellcheck: "false",
      autocapitalize: "off",
      enterkeyhint: "go",
      ...(typing ? { autofocus: "" } : {}),
    },
  });
  const empty = h("p", { cls: "nt-empty", attrs: { role: "status", hidden: "" } });
  // Os projetos rolam dentro de .nt-scroll; "Outra pasta…" fica fora dele, sempre à vista no fim.
  const scroller = h("div", { cls: "nt-scroll", attrs: { role: "group" } });
  const list = h("div", { cls: "nt-list", attrs: { id: "nt-list", role: "listbox", "aria-label": "Projetos" } }, scroller);
  // Região viva do "Criando tarefa…": existe desde a abertura e só o texto muda. O aria-busy fica na lista (o
  // que está ocupado), não no diálogo: um ancestral ocupado pode calar o anúncio desta mensagem.
  const status = h("p", { cls: "hint nt-status", attrs: { role: "status" } });
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const cancelBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const dialog = openDialog(
    h(
      "div",
      { cls: "cfg nt" },
      h("h2", { text: opts.title ?? "Nova tarefa", attrs: typing ? {} : { tabindex: "-1", autofocus: "" } }),
      launcherBar,
      h("div", { cls: "field" }, input),
      empty,
      list,
      // "Criando tarefa…" e o erro dividem a mesma linha (nunca aparecem juntos): o diálogo não cresce.
      h("div", { cls: "nt-msgs" }, status, err),
      h("div", { cls: "row-actions" }, cancelBtn),
    ),
    "ask",
  );
  dialog.classList.add("mid");
  cancelBtn.addEventListener("click", () => dialog.close());

  // Cada item da lista sabe o que fazer ao ser escolhido. O último é sempre "Outra pasta…".
  let runs: (() => Promise<void> | void)[] = [];
  let active = -1;
  let busy = false;

  const setActive = (i: number, scroll: boolean): void => {
    active = i;
    list.querySelectorAll<HTMLElement>(".nt-opt").forEach((el, k) => {
      el.classList.toggle("active", k === i);
      el.setAttribute("aria-selected", String(k === i));
      if (k === i && scroll) el.scrollIntoView({ block: "nearest" });
    });
    if (i >= 0) input.setAttribute("aria-activedescendant", `nt-o-${i}`);
    else input.removeAttribute("aria-activedescendant");
  };

  // Escolher: o erro do motor fica no diálogo; sucesso fecha. Uma escolha em curso trava as outras.
  const pick = async (i: number): Promise<void> => {
    const run = runs[i];
    if (busy || !run) return;
    busy = true;
    dialog.classList.add("busy");
    list.setAttribute("aria-busy", "true");
    // "Outra pasta…" (o último item) só abre o navegador de pastas: nada está sendo criado.
    if (i < runs.length - 1) status.textContent = "Criando tarefa…";
    err.textContent = "";
    try {
      await run();
      if (dialog.open) dialog.close();
    } catch (e) {
      err.textContent = errorText(e);
    } finally {
      busy = false;
      dialog.classList.remove("busy");
      list.removeAttribute("aria-busy");
      status.textContent = "";
    }
  };

  const option = (i: number, cls: string, label: string, kids: HTMLElement[]): HTMLElement =>
    h(
      "div",
      {
        cls: `nt-opt ${cls}`,
        attrs: { id: `nt-o-${i}`, role: "option", "aria-selected": "false", "aria-label": label },
        on: {
          click: () => void pick(i),
          // Só o mouse em movimento muda o ativo (rolar a lista sob o ponteiro não deve mudar).
          mousemove: () => {
            if (i !== active) setActive(i, false);
          },
        },
      },
      ...kids,
    );

  const render = (): void => {
    const q = input.value;
    const found = projectChoices(machines, views, q);
    runs = found.map((c) => () => newTerminal(c.view.workspace, a, fromSidebar, selectedLauncher, opts.wallTile));
    runs.push(() => {
      pickFolder((ws) => newTerminal(ws, a, fromSidebar, selectedLauncher, opts.wallTile));
    });
    const grouped = q.trim() === "";
    const rows: HTMLElement[] = [];
    let lastSub = "";
    found.forEach((c, i) => {
      if (grouped && c.sub !== lastSub) {
        lastSub = c.sub;
        rows.push(h("div", { cls: "nt-group-head", text: c.sub, attrs: { role: "presentation", "aria-hidden": "true" } }));
      }
      rows.push(
        option(i, "", `${c.label} ${c.sub}`, [
          h("span", { cls: "nt-name", text: c.label }),
          ...(grouped ? [] : [h("span", { cls: "nt-machine", text: c.sub })]),
        ]),
      );
    });
    scroller.replaceChildren(...rows);
    list.replaceChildren(scroller, option(found.length, "nt-other", OTHER_LABEL, [h("span", { cls: "nt-name", text: OTHER_LABEL })]));
    empty.hidden = found.length > 0;
    empty.textContent = found.length > 0 ? "" : views.length === 0 && q.trim() === "" ? "Nenhum projeto ainda." : `Nenhum projeto com “${q.trim()}”.`;
    setActive(initialActive(found.length), false);
  };

  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0) void pick(active);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive(stepActive(active, runs.length, e.key), true);
    }
  });

  render();
  return dialog;
}
