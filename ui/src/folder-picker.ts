// "Abrir pasta" ("Adicionar projeto…", "Outra pasta…" e o + da máquina): navega pelas pastas de uma máquina e
// crava a escolhida como workspace.
import { createWorkspace, listAliases, listDirs, type DirListing, type Workspace } from "./api";
import { bindError, errorText, field, h } from "./dom";
import { canOpen, childPath, filterDirs, hiddenCount, listingNote, markKnown, pinWorkspace, visibleDirs } from "./folders";
import { openDialog } from "./layout";
import { Generation } from "./view";

export interface FolderPickerOpts {
  workspaces: Workspace[]; // pastas já cravadas
  onPicked(ws: Workspace): Promise<void> | void; // erro aparece no diálogo; sucesso fecha
  onOpenSettings(): void;
  alias?: string; // máquina já escolhida (o + da máquina no menu); sem ela, a primeira da lista
  title?: string;
  openLabel?: string;
}

export function openFolderPicker(opts: FolderPickerOpts): HTMLDialogElement {
  const select = h("select", { attrs: { "aria-label": "Máquina", disabled: "" } });
  const noAlias = h("p", { cls: "hint", attrs: { hidden: "" } }, "Cadastre uma máquina primeiro em ⚙");
  const openSettingsBtn = h("button", { cls: "btn", text: "Abrir ⚙", attrs: { type: "button", hidden: "" } });
  const pathInput = h("input", {
    attrs: { type: "text", id: "fp-path", autocomplete: "off", spellcheck: "false", autocapitalize: "off" },
  });
  const goBtn = h("button", { cls: "btn", text: "Ir", attrs: { type: "submit" } });
  // Campo com rótulo visível e o estilo dos outros campos (.field input); o caminho é em fonte mono.
  const pathForm = h(
    "form",
    { cls: "field" },
    h("label", { cls: "field-label", text: "Caminho", attrs: { for: "fp-path" } }),
    h("div", { cls: "fp-path" }, pathInput, goBtn),
  );
  const upBtn = h("button", { cls: "btn", text: "Pasta acima", attrs: { type: "button", disabled: "" } });
  // Filtro de texto da lista da pasta atual. Sem foco inicial: o teclado do celular não pode cobrir a lista.
  const filterInput = h("input", {
    attrs: {
      type: "text",
      "aria-label": "Filtrar pastas",
      placeholder: "Filtrar pastas",
      autocomplete: "off",
      spellcheck: "false",
      autocapitalize: "off",
    },
  });
  const hiddenBtn = h("button", { cls: "btn", attrs: { type: "button", hidden: "" } });
  const status = h("p", { cls: "hint", attrs: { role: "status" } });
  const list = h("div", { cls: "choice-list fp-list" });
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  bindError(pathInput, err); // o erro da listagem é do caminho
  const cancelBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const openBtn = h("button", { cls: "btn primary", text: opts.openLabel ?? "Adicionar esta pasta", attrs: { type: "button", disabled: "" } });

  // Cópia deste diálogo: o que for criado aqui entra nela, então uma nova tentativa não duplica.
  const known = [...opts.workspaces];
  let alias = "";
  let cur: DirListing | null = null;
  let showHidden = false;
  let loading = true;
  let busy = false;
  const gen = new Generation();

  // Repinta tudo a partir do estado. Sem carga em curso, a nota reflete a listagem atual.
  const render = (): void => {
    const c = cur;
    const n = c ? hiddenCount(c.dirs) : 0;
    hiddenBtn.hidden = n === 0;
    hiddenBtn.textContent = showHidden ? "Esconder ocultas" : `Mostrar ocultas (${n})`;
    upBtn.disabled = !c || c.parent === "";
    openBtn.disabled = !canOpen(c, pathInput.value, loading) || busy;
    status.textContent = loading ? "Carregando…" : c ? listingNote(c, showHidden, filterInput.value) : "";
    list.replaceChildren(...folderButtons(c));
  };

  // Projetos desta máquina (caminho absoluto): as pastas da lista que estão aqui levam "já é projeto".
  const projectPaths = (): string[] => known.filter((w) => w.alias === alias).map((w) => w.dir);

  const folderButtons = (c: DirListing | null): HTMLElement[] => {
    if (!c) return [];
    const names = filterDirs(visibleDirs(c.dirs, showHidden), filterInput.value);
    const entries = names.map((name) => ({ name, path: childPath(c.path, name) }));
    return markKnown(entries, projectPaths()).map((e) =>
      h(
        "button",
        { cls: "btn choice", attrs: { type: "button" }, on: { click: () => void go(e.path) } },
        h("span", { cls: "choice-label", text: e.name }),
        e.known ? h("span", { cls: "tag", text: "já é projeto" }) : null,
      ),
    );
  };

  // A repintura troca os botões da lista, e o que estava com o foco (a pasta que o ↓ e o Enter acabaram de
  // abrir) some: o foco cairia no body. Depois da listagem ele vai para o campo de filtro; no toque, para a
  // primeira pasta (o campo abriria o teclado do celular sobre a lista). Foco que já está noutro controle
  // do diálogo (Pasta acima, o caminho) não se mexe.
  const typing = globalThis.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const keepFocus = (): void => {
    if (dialog.contains(document.activeElement)) return;
    const first = list.querySelector<HTMLElement>("button");
    (typing ? filterInput : (first ?? titleEl)).focus({ preventScroll: true });
  };

  // Carga de uma pasta. Respostas fora de ordem são descartadas: vale só a última tocada.
  const go = async (path: string): Promise<void> => {
    gen.bump();
    const mark = gen.mark();
    loading = true;
    err.textContent = "";
    render();
    try {
      const l = await listDirs(alias, path);
      if (!gen.isCurrent(mark)) return;
      cur = l;
      loading = false;
      pathInput.value = l.path;
      filterInput.value = ""; // o filtro era da pasta de antes
      render();
      keepFocus();
    } catch (e) {
      if (!gen.isCurrent(mark)) return;
      loading = false;
      pathInput.value = cur?.path ?? path;
      err.textContent = errorText(e);
      render();
      keepFocus();
    }
  };

  // Foco inicial no título (não no campo de texto): o teclado do celular não cobre a lista.
  const titleEl = h("h2", { cls: "fp-title", text: opts.title ?? "Adicionar projeto", attrs: { tabindex: "-1", autofocus: "" } });
  const dialog = openDialog(
    h(
      "div",
      { cls: "cfg fp" },
      titleEl,
      field("Máquina", select, h("div", { cls: "hint-row" }, noAlias, openSettingsBtn)),
      pathForm,
      h("div", { cls: "row-actions fp-nav" }, upBtn, hiddenBtn),
      h("div", { cls: "field" }, filterInput),
      status,
      list,
      err,
      h("div", { cls: "row-actions" }, cancelBtn, openBtn),
    ),
  );
  dialog.classList.add("wide");

  // Editar o campo sem Ir desliga "Abrir esta pasta" até a listagem bater com o campo.
  pathInput.addEventListener("input", render);

  // O filtro repinta a lista a cada letra. Enter entra na primeira pasta que sobrou (com filtro escrito);
  // ↓ e ↑ andam entre o campo e as pastas.
  filterInput.addEventListener("input", render);
  const walk = (e: KeyboardEvent, from: HTMLElement): void => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const els: HTMLElement[] = [filterInput, ...list.querySelectorAll<HTMLElement>("button")];
    const i = els.indexOf(from);
    if (i < 0) return;
    e.preventDefault();
    els[Math.min(els.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))].focus();
  };
  filterInput.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (filterInput.value.trim() !== "") list.querySelector("button")?.click();
      return;
    }
    walk(e, filterInput);
  });
  list.addEventListener("keydown", (e) => {
    const btn = (e.target as HTMLElement).closest("button");
    if (btn) walk(e, btn);
  });

  pathForm.addEventListener("submit", (e) => {
    e.preventDefault();
    void go(pathInput.value.trim() || "~");
  });

  upBtn.addEventListener("click", () => {
    const c = cur;
    if (c && c.parent !== "") void go(c.parent);
  });

  hiddenBtn.addEventListener("click", () => {
    showHidden = !showHidden;
    render();
  });

  // Trocar a máquina zera a listagem e começa de novo na home dela.
  select.addEventListener("change", () => {
    alias = select.value;
    cur = null;
    pathInput.value = "";
    filterInput.value = "";
    void go("~");
  });

  cancelBtn.addEventListener("click", () => dialog.close());

  openSettingsBtn.addEventListener("click", () => {
    dialog.close();
    opts.onOpenSettings();
  });

  openBtn.addEventListener("click", async () => {
    const c = cur;
    if (!c || !canOpen(c, pathInput.value, loading)) return;
    err.textContent = "";
    busy = true;
    render();
    try {
      const ws = await pinWorkspace(known, alias, c.path, createWorkspace);
      await opts.onPicked(ws);
      dialog.close();
    } catch (e) {
      err.textContent = errorText(e);
    } finally {
      busy = false;
      render();
    }
  });

  // Carrega as máquinas; sem nenhuma, o seletor some e o atalho leva ao ⚙.
  void (async () => {
    try {
      const aliases = await listAliases();
      for (const a of aliases) {
        select.append(h("option", { text: a.name, attrs: { value: a.name } }));
      }
      if (aliases.length === 0) {
        loading = false;
        noAlias.hidden = false;
        openSettingsBtn.hidden = false;
        select.hidden = true;
        render();
        return;
      }
      // Máquina pedida só vale se ela está na lista; senão, a primeira.
      alias = aliases.some((a) => a.name === opts.alias) ? (opts.alias as string) : aliases[0].name;
      select.value = alias;
      select.disabled = false;
      await go("~");
    } catch (e) {
      loading = false;
      err.textContent = errorText(e);
      render();
    }
  })();

  render();
  return dialog;
}
