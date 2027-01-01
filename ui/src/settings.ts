// ⚙ Configurações: Máquinas, Lançador, Tela, Chaves das máquinas e Exportar / importar (e a chave deste aparelho, quando o
// motor tem uma), numa tela só, cada uma numa seção que abre e fecha (spec §7).
import {
  createAlias,
  deleteAlias,
  deleteHostKey,
  exportAll,
  getPublicKey,
  importAll,
  listAliases,
  listHostKeys,
  listLaunchers,
  listSSHConfig,
  putLaunchers,
  type Alias,
  type ExportDoc,
  type Launcher,
} from "./api";
import { aliasForm } from "./dialogs";
import { HOSTKEYS_TITLE } from "./forms";
import { errorText, h, type Child } from "./dom";
import { ICON_CHEVRON, glyph } from "./icons";
import { loadKeybarMode, saveKeybarMode, type KeybarMode } from "./keybar";
import { openDialog, openShortcutsDialog } from "./layout";
import { authorizedKeysLine } from "./pubkey";
import { parseFontSize } from "./reconnect";
import { clip } from "./risk";
import { confirmDialog } from "./choices";
import { savedFontSize } from "./terminal";
import { showToast } from "./toast";

// O que a tela principal entrega ao abrir ⚙: o armazenamento dela (a mesma Storage de main.ts, memória da
// página quando o navegador bloqueia), o recarregar depois de um cadastro e o reaplicar da barra de teclas.
export interface SettingsOpts {
  storage: Storage;
  // Cadastro mudou (máquina, lançador, chave de host, importação): recarrega a lista e os lançadores.
  onChanged(): void;
  // Só a barra de teclas mudou: reaplica o atributo da tela, sem pedir lista nem lançadores.
  onKeybarMode(): void;
  // Tamanho da letra do terminal mudou: reaplica no terminal principal e nos quadros.
  onFontSize?(): void;
  // Reconecta uma máquina cadastrada (derruba o pool SSH no motor e refaz os sockets abertos).
  onReconnect?(alias: string): Promise<void> | void;
  // Abre uma seção expandida e opcionalmente já aciona o formulário ou importador de ~/.ssh/config.
  expand?: "machines";
  autoAdd?: boolean;
  autoImport?: boolean;
}

interface Ctx {
  storage: Storage;
  onChanged: () => void;
  onKeybarMode: () => void;
  onFontSize?: () => void;
  onReconnect?: (alias: string) => Promise<void> | void;
  // Ligado depois que a seção de host keys existe: Confiar no alias recarrega a lista.
  reloadHostKeys: () => Promise<void>;
  // Promessa compartilhada de listAliases() para evitar requisição duplicada ao abrir ⚙.
  getAliases: (force?: boolean) => Promise<Alias[]>;
}

interface Section {
  el: HTMLElement;
  reload: () => Promise<void>;
}

// Uma seção que abre e fecha (spec §7): <details>, com o título no <summary>. O título segue um <h3> (a estrutura
// do diálogo vem dos títulos) e nada clicável entra no summary, que já é o botão de abrir: o + de Máquinas desceu
// para dentro da seção. Todas começam fechadas: ⚙ abre como um sumário de cinco linhas.
function section(title: string, ...children: Child[]): HTMLDetailsElement {
  const caret = glyph(ICON_CHEVRON, "cfg-caret");
  caret.setAttribute("aria-hidden", "true");
  return h("details", { cls: "cfg-sec" }, h("summary", { cls: "cfg-sum" }, caret, h("h3", { text: title })), h("div", { cls: "cfg-body" }, ...children));
}

// Erro numa seção: o texto e, com a seção fechada, ela abre. Dentro de um <details> fechado o aviso não aparece
// nem é anunciado.
function fail(err: HTMLElement, text: string): void {
  err.textContent = text;
  if (text !== "") err.closest("details")?.setAttribute("open", "");
}

function aliasesSection(ctx: Ctx, openOpts?: { expand?: boolean; autoAdd?: boolean; autoImport?: boolean }): Section {
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const list = h("ul", { cls: "cfg-list" });
  const addBtn = h("button", { cls: "btn", text: "Adicionar máquina", attrs: { type: "button" } });
  const importBtn = h("button", { cls: "btn", text: "Importar do ~/.ssh/config", attrs: { type: "button" } });
  const slot = h("div", { cls: "cfg-slot" });
  const secEl = section("Máquinas", list, slot, h("div", { cls: "row-actions" }, addBtn, importBtn), err);
  if (openOpts?.expand) secEl.open = true;

  const reload = async (force = false): Promise<void> => {
    err.textContent = "";
    try {
      const aliases = await ctx.getAliases(force);
      if (aliases.length === 0) secEl.open = true;
      list.replaceChildren(
        ...aliases.map((a) => {
          const reconnect = ctx.onReconnect
            ? h("button", {
                cls: "btn small",
                text: "Reconectar",
                attrs: { type: "button", "aria-label": `Reconectar máquina ${a.name}` },
              })
            : null;
          reconnect?.addEventListener("click", async () => {
            reconnect.disabled = true;
            reconnect.textContent = "Reconectando…";
            try {
              await ctx.onReconnect?.(a.name);
            } finally {
              reconnect.disabled = false;
              reconnect.textContent = "Reconectar";
            }
          });
          const remove = h("button", { cls: "btn small danger", text: "Remover", attrs: { type: "button", "aria-label": `Remover máquina ${a.name}` } });
          remove.addEventListener("click", async () => {
            const ok = await confirmDialog(`Remover a máquina ${clip(a.name, 40)}?`, "Ela sai da lista de máquinas e some do menu. Nada é apagado na própria máquina.", { danger: true, ok: "Remover máquina" });
            if (!ok) return;
            try {
              await deleteAlias(a.name);
              ctx.onChanged();
              await reload(true);
              void ctx.reloadHostKeys();
            } catch (e) {
              fail(err, errorText(e));
            }
          });
          return h(
            "li",
            { cls: "cfg-item" },
            h(
              "div",
              { cls: "cfg-item-main" },
              h("strong", { text: a.name }),
              h("div", { cls: "cfg-item-sub", text: `${a.user}@${a.host}:${a.port}` }),
            ),
            reconnect,
            remove,
          );
        }),
      );
      if (aliases.length === 0) list.replaceChildren(h("li", { cls: "hint", text: "Nenhuma máquina cadastrada." }));
    } catch (e) {
      fail(err, errorText(e));
    }
  };

  let formGen = 0;

  const resetButtons = (): void => {
    addBtn.disabled = false;
    importBtn.disabled = false;
  };

  const openAddForm = (): void => {
    formGen += 1;
    secEl.open = true;
    addBtn.disabled = true;
    importBtn.disabled = false;
    const form = aliasForm({
      onSaved: () => {
        formGen += 1;
        slot.replaceChildren();
        resetButtons();
        ctx.onChanged();
        void reload(true).then(() => ctx.reloadHostKeys());
      },
      onCancel: () => {
        formGen += 1;
        slot.replaceChildren();
        resetButtons();
      },
      onHostKeysChanged: () => void ctx.reloadHostKeys(),
    });
    slot.replaceChildren(form);
    // Paste-first: o endereço recebe o foco, o nome vem depois.
    form.querySelector<HTMLInputElement>('input[aria-label="Endereço"]')?.focus();
  };

  const openImportSSH = async (): Promise<void> => {
    const myGen = ++formGen;
    secEl.open = true;
    importBtn.disabled = true;
    addBtn.disabled = false;
    err.textContent = "";
    slot.replaceChildren(h("p", { cls: "hint", text: "Lendo ~/.ssh/config…" }));
    try {
      const hosts = await listSSHConfig();
      if (myGen !== formGen) return;
      if (hosts.length === 0) {
        slot.replaceChildren(
          h(
            "div",
            { cls: "ssh-import-box" },
            h("p", { cls: "hint", text: "Nenhum host específico encontrado em ~/.ssh/config." }),
            h("div", { cls: "row-actions" }, h("button", { cls: "btn small", text: "Fechar", attrs: { type: "button" }, on: { click: () => { formGen += 1; slot.replaceChildren(); resetButtons(); } } })),
          ),
        );
        return;
      }
      const checks: { name: string; user: string; host: string; port: number; cb: HTMLInputElement; row: HTMLElement }[] = [];
      const rows = hosts.map((host) => {
        const cb = h("input", {
          attrs: {
            type: "checkbox",
            ...(host.exists ? { disabled: "" } : { checked: "" }),
          },
        }) as HTMLInputElement;
        const row = h(
          "label",
          { cls: host.exists ? "ssh-import-row exists" : "ssh-import-row" },
          cb,
          h(
            "span",
            { cls: "ssh-import-main" },
            h("strong", { text: host.name }),
            h("span", { cls: "cfg-item-sub", text: `${host.user}@${host.host}:${host.port}` }),
          ),
          host.exists ? h("span", { cls: "ssh-import-badge", text: "já cadastrada" }) : null,
        );
        checks.push({ name: host.name, user: host.user, host: host.host, port: host.port, cb, row });
        return row;
      });
      const applyBtn = h("button", { cls: "btn primary small", text: "Importar selecionadas", attrs: { type: "button" } });
      const cancelBtn = h("button", { cls: "btn small", text: "Cancelar", attrs: { type: "button" } });
      const importErr = h("p", { cls: "msg danger line", attrs: { role: "alert" } });

      cancelBtn.addEventListener("click", () => {
        formGen += 1;
        slot.replaceChildren();
        resetButtons();
      });
      applyBtn.addEventListener("click", async () => {
        const picked = checks.filter((c) => !c.cb.disabled && c.cb.checked);
        if (picked.length === 0) {
          formGen += 1;
          slot.replaceChildren();
          resetButtons();
          return;
        }
        applyBtn.disabled = true;
        cancelBtn.disabled = true;
        importErr.textContent = "";
        const failed: string[] = [];
        for (const p of picked) {
          try {
            await createAlias(p.name, { user: p.user, host: p.host, port: p.port });
            p.cb.checked = false;
            p.cb.disabled = true;
            p.row.classList.add("exists");
            if (!p.row.querySelector(".ssh-import-badge")) {
              p.row.append(h("span", { cls: "ssh-import-badge", text: "já cadastrada" }));
            }
          } catch (e) {
            failed.push(`${p.name}: ${errorText(e)}`);
          }
        }
        ctx.onChanged();
        await reload(true);
        void ctx.reloadHostKeys();
        if (myGen !== formGen) return;
        if (failed.length > 0) {
          importErr.textContent = failed.join(" · ");
          applyBtn.disabled = false;
          cancelBtn.disabled = false;
        } else {
          showToast(`${picked.length} ${picked.length === 1 ? "máquina importada" : "máquinas importadas"}`, { ms: 3000 });
          formGen += 1;
          slot.replaceChildren();
          resetButtons();
        }
      });

      slot.replaceChildren(
        h(
          "div",
          { cls: "ssh-import-box" },
          h("p", { cls: "hint", text: "Selecione as máquinas de ~/.ssh/config para importar (somente host, usuário e porta)." }),
          h("div", { cls: "ssh-import-list" }, ...rows),
          importErr,
          h("div", { cls: "row-actions" }, cancelBtn, applyBtn),
        ),
      );
    } catch (e) {
      if (myGen !== formGen) return;
      slot.replaceChildren();
      resetButtons();
      fail(err, errorText(e));
    }
  };

  addBtn.addEventListener("click", openAddForm);
  importBtn.addEventListener("click", () => void openImportSSH());

  if (openOpts?.autoAdd) openAddForm();
  else if (openOpts?.autoImport) void openImportSSH();

  return { el: secEl, reload: () => reload(false) };
}

function launcherSection(ctx: Ctx): Section {
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const okMsg = h("p", { cls: "msg line ok", attrs: { role: "status" } });
  const rows = h("div", { cls: "lnch-rows" });
  const addBtn = h("button", { cls: "btn", text: "Adicionar", attrs: { type: "button" } });
  const saveBtn = h("button", { cls: "btn primary", text: "Salvar", attrs: { type: "button" } });

  const clearFeedback = (): void => {
    okMsg.textContent = "";
  };

  const addRow = (l: Launcher, beforeEl?: Element | null): void => {
    const name = h("input", { attrs: { type: "text", "aria-label": "Nome do lançador", value: l.name, autocomplete: "off" } });
    const cmd = h("input", { attrs: { type: "text", "aria-label": "Comando", value: l.cmd, autocomplete: "off", spellcheck: "false" } });
    const resume = h("input", { attrs: { type: "text", "aria-label": "Retomada", value: l.resume, autocomplete: "off", spellcheck: "false" } });
    // O nome do botão diz qual lançador ele remove (e acompanha o campo Nome enquanto se digita).
    const delLabel = (n: string): string => `Remover lançador ${n.trim() === "" ? "novo" : n.trim()}`;
    const del = h("button", {
      cls: "btn small danger",
      text: "×",
      attrs: { type: "button", "aria-label": delLabel(l.name), title: delLabel(l.name) },
    });
    name.addEventListener("input", () => {
      const lbl = delLabel(name.value);
      del.setAttribute("aria-label", lbl);
      del.title = lbl;
      clearFeedback();
    });
    cmd.addEventListener("input", clearFeedback);
    resume.addEventListener("input", clearFeedback);
    const row = h(
      "div",
      { cls: "lnch-row" },
      h("label", { cls: "field" }, h("span", { text: "Nome" }), name),
      h("label", { cls: "field" }, h("span", { text: "Comando" }), cmd),
      h("label", { cls: "field" }, h("span", { text: "Retomada" }), resume),
      del,
    );
    del.addEventListener("click", () => {
      clearFeedback();
      const snap: Launcher = { name: name.value.trim(), cmd: cmd.value.trim(), resume: resume.value.trim() };
      const idx = Array.from(rows.children).indexOf(row);
      row.remove();
      if (snap.name !== "" || snap.cmd !== "" || snap.resume !== "") {
        showToast(`Lançador removido: ${clip(snap.name || snap.cmd, 32)}`, {
          ms: 5000,
          action: {
            label: "Desfazer",
            run: () => {
              const ref = rows.children[idx] ?? null;
              addRow(snap, ref);
            },
          },
        });
      }
    });
    if (beforeEl && beforeEl.parentElement === rows) rows.insertBefore(row, beforeEl);
    else rows.append(row);
  };

  const collect = (): Launcher[] =>
    Array.from(rows.querySelectorAll<HTMLElement>(".lnch-row")).map((row) => {
      const [n, c, r] = Array.from(row.querySelectorAll<HTMLInputElement>("input"));
      return { name: n?.value.trim() ?? "", cmd: c?.value.trim() ?? "", resume: r?.value.trim() ?? "" };
    });

  const reload = async (): Promise<void> => {
    err.textContent = "";
    clearFeedback();
    try {
      const launchers = await listLaunchers();
      rows.replaceChildren();
      for (const l of launchers) addRow(l);
    } catch (e) {
      fail(err, errorText(e));
    }
  };

  addBtn.addEventListener("click", () => {
    clearFeedback();
    addRow({ name: "", cmd: "", resume: "" });
  });

  saveBtn.addEventListener("click", async () => {
    err.textContent = "";
    clearFeedback();
    saveBtn.disabled = true;
    try {
      const saved = await putLaunchers(collect());
      rows.replaceChildren();
      for (const l of saved) addRow(l);
      okMsg.textContent = "Salvo.";
      ctx.onChanged();
    } catch (e) {
      fail(err, errorText(e));
    } finally {
      saveBtn.disabled = false;
    }
  });

  const actions = h("div", { cls: "row-actions" }, addBtn, saveBtn);
  const hint = h("p", { cls: "hint", text: "Os que têm comando aparecem na barra em cima do terminal e em Nova tarefa." });
  return { el: section("Lançador", hint, rows, actions, okMsg, err), reload };
}

function hostKeysSection(ctx: Ctx): Section {
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const list = h("ul", { cls: "cfg-list" });

  const reload = async (): Promise<void> => {
    err.textContent = "";
    try {
      const [keys, aliases] = await Promise.all([listHostKeys(), ctx.getAliases().catch(() => [])]);
      list.replaceChildren(
        ...keys.map((k) => {
          const matched = aliases
            .filter((a) => {
              const host = a.host.includes(":") && !a.host.startsWith("[") ? `[${a.host}]` : a.host;
              return a.port === 22
                ? k.hostPort === `${host}:22` || k.hostPort === a.host
                : k.hostPort === `${host}:${a.port}`;
            })
            .map((a) => a.name);
          const heading = matched.length > 0 ? `${matched.join(", ")} — ${k.hostPort}` : k.hostPort;
          const forget = h("button", { cls: "btn small danger", text: "Esquecer", attrs: { type: "button", "aria-label": `Esquecer chave de ${heading}` } });
          forget.addEventListener("click", async () => {
            const ok = await confirmDialog(`Esquecer a chave de ${heading}?`, "A próxima conexão com esse servidor vai pedir confiança de novo.", { danger: true, ok: "Esquecer chave" });
            if (!ok) return;
            try {
              await deleteHostKey(k.hostPort);
              ctx.onChanged();
              await reload();
            } catch (e) {
              fail(err, errorText(e));
            }
          });
          return h(
            "li",
            { cls: "cfg-item" },
            h(
              "div",
              { cls: "cfg-item-main" },
              h("strong", { text: heading }),
              h("div", { cls: "cfg-item-sub", text: k.fingerprint }),
            ),
            forget,
          );
        }),
      );
      if (keys.length === 0) list.replaceChildren(h("li", { cls: "hint", text: "Nenhuma chave guardada." }));
    } catch (e) {
      fail(err, errorText(e));
    }
  };

  return { el: section(HOSTKEYS_TITLE, list, err), reload };
}

// exportRow vem de fora: openSettings a esconde quando o motor tem chave própria (APK), porque
// o download do Exportar (blob:) não funciona na WebView.
function transferSection(ctx: Ctx, reloadAll: () => Promise<void>): { el: HTMLElement; exportRow: HTMLElement } {
  const status = h("p", { cls: "msg line", attrs: { role: "status" } });
  const exportBtn = h("button", { cls: "btn", text: "Exportar", attrs: { type: "button" } });
  // .json e */*: o seletor do Android não pode esconder o arquivo por causa do tipo MIME; a
  // tela valida o conteúdo de qualquer forma.
  const fileInput = h("input", { attrs: { type: "file", accept: ".json,application/json,*/*", "aria-label": "Arquivo para importar" } });
  const exportRow = h("div", { cls: "row-actions" }, exportBtn);

  const setStatus = (text: string, tone: "ok" | "danger" | "") => {
    status.textContent = text;
    status.className = tone ? `msg line ${tone}` : "msg line";
  };

  exportBtn.addEventListener("click", async () => {
    setStatus("", "");
    exportBtn.disabled = true;
    try {
      const doc = await exportAll();
      const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }));
      const a = h("a", { attrs: { href: url, download: "tilde-config.json" } });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e) {
      setStatus(errorText(e), "danger");
    } finally {
      exportBtn.disabled = false;
    }
  });

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    setStatus("", "");
    let doc: ExportDoc;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        setStatus("Arquivo não é um export do Tilde.", "danger");
        return;
      }
      doc = parsed as ExportDoc;
    } catch {
      setStatus("Arquivo não é JSON válido.", "danger");
      return;
    }
    const nMach = Array.isArray(doc.aliases) ? doc.aliases.length : 0;
    const nWs = Array.isArray(doc.workspaces) ? doc.workspaces.length : 0;
    const nLnch = Array.isArray(doc.launchers) ? doc.launchers.length : 0;
    const ok = await confirmDialog(
      `Importar ${clip(file.name, 40)}?`,
      `Mescla ${nMach} máquina(s), ${nWs} projeto(s) e ${nLnch} lançador(es). Máquinas novas são adicionadas (se uma já existir com outro endereço, a importação é recusada). Lançadores com o mesmo nome são substituídos; projetos que já existem são ignorados.`,
      { ok: "Importar" },
    );
    if (!ok) return;
    try {
      await importAll(doc);
      setStatus("Importado.", "ok");
      ctx.onChanged();
      await reloadAll();
    } catch (e) {
      setStatus(errorText(e), "danger");
    }
  });

  const el = section(
    "Exportar / importar",
    exportRow,
    h("p", { cls: "hint", text: "Importar mescla: máquinas novas são adicionadas (se uma já existir com outro endereço, a importação é recusada). Lançadores com o mesmo nome são substituídos; projetos que já existem são ignorados." }),
    h("label", { cls: "field" }, h("span", { text: "Importar arquivo" }), fileInput),
    status,
  );
  return { el, exportRow };
}

// Copia o texto: a API do navegador primeiro; sem ela (ou negada), seleciona um campo oculto
// dentro de `container` (o ⚙ é showModal: o resto da página fica inerte) e usa execCommand("copy").
// Só devolve true se o campo recebeu o foco e a cópia foi aceita.
async function copyText(text: string, container: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Sem API de área de transferência: cai no fallback abaixo.
  }
  const area = h("textarea", { attrs: { readonly: "", "aria-hidden": "true" } });
  area.value = text;
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  container.append(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const selected = document.activeElement === area;
    const copied = document.execCommand("copy");
    return selected && copied;
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

// Chave deste aparelho: a chave, a linha pronta para authorized_keys e os botões de copiar/compartilhar.
function pubkeySection(key: string): HTMLElement {
  const status = h("p", { cls: "msg line", attrs: { role: "status" } });
  const line = authorizedKeysLine(key);

  // "Copiado" aparece por 2 s no próprio botão.
  const copyButton = (label: string, aria: string, text: string): HTMLButtonElement => {
    const btn = h("button", { cls: "btn small", text: label, attrs: { type: "button", "aria-label": aria } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    btn.addEventListener("click", async () => {
      status.textContent = "";
      status.className = "msg line";
      const container = btn.closest("dialog") ?? document.body;
      if (!(await copyText(text, container))) {
        status.textContent = "Não foi possível copiar — selecione e copie manualmente.";
        status.className = "msg line danger";
        return;
      }
      // A área de transferência pode ter tirado o foco (campo oculto removido): devolve ao botão.
      btn.focus();
      btn.textContent = "Copiado";
      clearTimeout(timer);
      timer = setTimeout(() => {
        btn.textContent = label;
      }, 2000);
    });
    return btn;
  };

  const shareBtn = h("button", { cls: "btn small", text: "Compartilhar", attrs: { type: "button" } });
  shareBtn.addEventListener("click", async () => {
    try {
      await navigator.share({ title: "Chave deste aparelho", text: key });
    } catch (e) {
      // Cancelar o compartilhamento não é erro.
      if (e instanceof DOMException && e.name === "AbortError") return;
      status.textContent = "Não foi possível compartilhar.";
      status.className = "msg line danger";
    }
  });

  return section(
    "Chave deste aparelho",
    h("p", { cls: "hint", text: "Chave pública deste aparelho. Autorize-a na máquina para o Tilde entrar sem senha." }),
    h("code", { cls: "pubkey-key", text: key }),
    h(
      "div",
      { cls: "row-actions" },
      copyButton("Copiar chave", "Copiar chave", key),
      typeof navigator.share === "function" ? shareBtn : null,
    ),
    h("p", { cls: "hint", text: "Linha pronta para colar no host:" }),
    h("code", { cls: "pubkey-key", text: line }),
    h("div", { cls: "row-actions" }, copyButton("Copiar linha", "Copiar linha", line)),
    status,
  );
}

// Tela: barra de teclas (segmented control), tamanho da letra (stepper) e botão de atalhos de teclado.
function screenSection(ctx: Ctx): HTMLElement {
  let current = loadKeybarMode(ctx.storage);
  const options: [KeybarMode, string][] = [
    ["auto", "Só celular"],
    ["always", "Sempre"],
    ["never", "Nunca"],
  ];
  const segBtns: HTMLButtonElement[] = [];
  const syncSeg = (): void => {
    for (let i = 0; i < options.length; i++) {
      const on = options[i][0] === current;
      segBtns[i].setAttribute("aria-checked", String(on));
      segBtns[i].classList.toggle("on", on);
      segBtns[i].tabIndex = on ? 0 : -1;
    }
  };
  const seg = h("div", { cls: "seg-ctrl", attrs: { role: "radiogroup", "aria-label": "Barra de teclas (Esc, Ctrl, setas)" } });
  options.forEach(([v, label], idx) => {
    const btn = h("button", {
      cls: "seg-btn",
      text: label,
      attrs: { type: "button", role: "radio", "aria-checked": String(v === current) },
      on: {
        click: () => {
          current = v;
          saveKeybarMode(ctx.storage, v);
          ctx.onKeybarMode();
          syncSeg();
        },
        keydown: (ev: Event) => {
          const e = ev as KeyboardEvent;
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const next = e.key === "ArrowRight" ? (idx + 1) % options.length : (idx - 1 + options.length) % options.length;
          current = options[next][0];
          saveKeybarMode(ctx.storage, current);
          ctx.onKeybarMode();
          syncSeg();
          segBtns[next].focus();
        },
      },
    }) as HTMLButtonElement;
    segBtns.push(btn);
    seg.append(btn);
  });
  syncSeg();

  const fontSizes = [10, 12, 13, 14, 15, 16, 18, 20, 22, 24];
  let curFont = savedFontSize(ctx.storage);
  let fontIdx = Math.max(0, fontSizes.indexOf(curFont));
  const fontVal = h("span", { cls: "step-val step-val-wide", attrs: { "aria-live": "polite" } });
  const fontDec = h("button", { cls: "step-btn", text: "−", attrs: { type: "button", "aria-label": "Diminuir letra do terminal" } }) as HTMLButtonElement;
  const fontInc = h("button", { cls: "step-btn", text: "+", attrs: { type: "button", "aria-label": "Aumentar letra do terminal" } }) as HTMLButtonElement;
  const applyFont = (idx: number): void => {
    fontIdx = Math.max(0, Math.min(fontSizes.length - 1, idx));
    curFont = parseFontSize(String(fontSizes[fontIdx]));
    fontVal.textContent = curFont === 14 ? `${curFont} px (padrão)` : `${curFont} px`;
    fontDec.disabled = fontIdx <= 0;
    fontInc.disabled = fontIdx >= fontSizes.length - 1;
  };
  const commitFont = (idx: number): void => {
    applyFont(idx);
    try {
      ctx.storage.setItem("pier.fontSize", String(curFont));
    } catch {
      // sem armazenamento
    }
    ctx.onFontSize?.();
  };
  fontDec.addEventListener("click", () => commitFont(fontIdx - 1));
  fontInc.addEventListener("click", () => commitFont(fontIdx + 1));
  applyFont(fontIdx);
  const fontStepper = h("div", { cls: "stepper stepper-lg", attrs: { role: "group", "aria-label": "Tamanho da letra do terminal" } }, fontDec, fontVal, fontInc);

  const shortcutsBtn = h("button", {
    cls: "btn",
    text: "Ver atalhos de teclado (?)",
    attrs: { type: "button" },
    on: { click: () => openShortcutsDialog() },
  });

  return section(
    "Tela",
    h("div", { cls: "field" }, h("span", { cls: "field-label", text: "Tamanho da letra do terminal" }), fontStepper),
    h("div", { cls: "field" }, h("span", { cls: "field-label", text: "Barra de teclas (Esc, Ctrl, setas)" }), seg),
    h("p", { cls: "hint", text: "O teclado do celular não tem Esc, Ctrl nem setas; a barra repõe essas teclas. No computador, com o teclado inteiro debaixo dos dedos, ela só come tela." }),
    h("div", { cls: "field" }, h("span", { cls: "field-label", text: "Atalhos de teclado" }), h("div", { cls: "row-actions row-start" }, shortcutsBtn)),
  );
}

// Abre ⚙ com as cinco seções fechadas (seis com a chave deste aparelho). Cada uma carrega os próprios dados ao abrir
// o diálogo; um erro de carga abre a seção dele (fail).
export function openSettings(opts: SettingsOpts): HTMLDialogElement {
  let aliasesReq: Promise<Alias[]> | null = null;
  const getAliases = (force = false): Promise<Alias[]> => {
    if (force || aliasesReq === null) {
      const req = listAliases();
      aliasesReq = req;
      req.catch(() => {
        if (aliasesReq === req) aliasesReq = null;
      });
    }
    return aliasesReq;
  };
  const ctx: Ctx = { ...opts, reloadHostKeys: async () => undefined, getAliases };
  const aliases = aliasesSection(ctx, {
    expand: opts.expand === "machines",
    autoAdd: opts.autoAdd,
    autoImport: opts.autoImport,
  });
  const launchers = launcherSection(ctx);
  const keys = hostKeysSection(ctx);
  ctx.reloadHostKeys = keys.reload;
  const reloadAll = () => {
    aliasesReq = null;
    return Promise.all([aliases.reload(), launchers.reload(), keys.reload()]).then(() => undefined);
  };
  const transfer = transferSection(ctx, reloadAll);

  // Lugar da seção de chave: aparece no topo só se o motor tem chave própria.
  const pubkeySlot = h("p", { cls: "hint", text: "Carregando chave deste aparelho…" });
  getPublicKey().then(
    (key) => {
      if (key) {
        pubkeySlot.replaceWith(pubkeySection(key));
        transfer.exportRow.style.display = "none";
      } else {
        pubkeySlot.remove();
      }
    },
    () => pubkeySlot.remove(),
  );

  // Fechar visível: em iPad/Android não há Esc.
  const closeBtn = h("button", { cls: "btn", text: "Fechar", attrs: { type: "button" } });
  const content = h(
    "div",
    { cls: "cfg" },
    h("div", { cls: "cfg-head" }, h("h2", { text: "Configurações" }), closeBtn),
    h("div", { cls: "cfg-secs" }, pubkeySlot, aliases.el, launchers.el, screenSection(ctx), keys.el, transfer.el),
  );
  const dialog = openDialog(content);
  dialog.classList.add("wide");
  closeBtn.addEventListener("click", () => dialog.close());
  if (opts.autoAdd) {
    dialog.querySelector<HTMLInputElement>('input[aria-label="Endereço"]')?.focus();
  }
  void reloadAll();
  return dialog;
}
