// Diálogos de cadastro: formulário de alias (dentro de ⚙) e "Confiar…" numa máquina de servidor novo.
import { createAlias, listAliases, putHostKey, testAlias, type AliasSpec, type AliasTest } from "./api";
import { bindError, errorText, field, h } from "./dom";
import { aliasNameFromHost, HOSTKEY_HINT, isStale, testMessage } from "./forms";
import { openDialog } from "./layout";

// "Confiar…" no menu, numa máquina cujo servidor é novo (hostkey-unknown). O mesmo caminho do formulário de
// alias: testAlias traz a impressão digital, o dono lê e confirma, e só então putHostKey grava a chave que
// ele viu. Nunca confia sem mostrar a impressão digital e sem um clique explícito; Cancelar fica em foco.
// onDone: a lista recarrega (a chave nova pode ter devolvido a máquina).
export function openTrustDialog(alias: string, onDone: () => void): HTMLDialogElement {
  const status = h("p", { cls: "msg line info", attrs: { role: "status" }, text: "Verificando o servidor…" });
  const fingerprint = h("p", { cls: "test-fp", attrs: { hidden: "" } });
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const trustBtn = h("button", { cls: "btn primary", text: "Confiar neste servidor", attrs: { type: "button", hidden: "" } });
  const closeBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const dialog = openDialog(
    h(
      "div",
      { cls: "cfg" },
      h("h2", { text: `Confiar na máquina ${alias}?` }),
      status,
      fingerprint,
      err,
      h("div", { cls: "row-actions" }, closeBtn, trustBtn),
    ),
  );
  closeBtn.addEventListener("click", () => dialog.close());

  let spec: AliasSpec | null = null;
  let seen: AliasTest | null = null; // o que o dono viu: a chave gravada é esta, não outra pedida depois

  const show = (r: AliasTest): void => {
    seen = null;
    fingerprint.hidden = true;
    trustBtn.hidden = true;
    if (r.result === "hostkey-unknown") {
      seen = r;
      status.className = "msg line info";
      status.textContent = "Primeira conexão com este servidor. Confira a impressão digital antes de confiar.";
      fingerprint.textContent = `Impressão digital: ${r.fingerprint}`;
      fingerprint.hidden = false;
      trustBtn.hidden = false;
      return;
    }
    closeBtn.textContent = "Fechar";
    status.className = r.result === "ok" ? "msg line ok" : "msg line danger";
    status.textContent = r.result === "hostkey-mismatch" ? `${testMessage(r)}. ${HOSTKEY_HINT}` : testMessage(r);
  };

  void (async () => {
    try {
      const a = (await listAliases()).find((x) => x.name === alias);
      if (!a) throw new Error("Esta máquina não está mais nas configurações.");
      spec = { user: a.user, host: a.host, port: a.port };
      const r = await testAlias(spec);
      show(r);
      if (r.result === "ok") onDone(); // já era confiável (outro aparelho confiou antes): a lista se atualiza
    } catch (e) {
      status.textContent = "";
      err.textContent = errorText(e);
      closeBtn.textContent = "Fechar";
    }
  })();

  trustBtn.addEventListener("click", async () => {
    if (!seen || !spec) return;
    const shown = seen;
    trustBtn.disabled = true;
    closeBtn.disabled = true;
    err.textContent = "";
    try {
      await putHostKey(shown.hostPort, shown.key);
      status.className = "msg line info";
      status.textContent = "Chave gravada. Testando a conexão…";
      const r = await testAlias(spec);
      show(r);
      onDone();
    } catch (e) {
      err.textContent = errorText(e);
    } finally {
      trustBtn.disabled = false;
      closeBtn.disabled = false;
    }
  });
  return dialog;
}

export interface AliasFormOpts {
  onSaved: () => void;
  onCancel: () => void;
  onHostKeysChanged: () => void;
}

// Formulário inline: Nome + Endereço, Testar, (Confiar), Salvar. Salvar só habilita após um teste ok
// do endereço atual; editar o endereço invalida o teste.
export function aliasForm(opts: AliasFormOpts): HTMLElement {
  const nameInput = h("input", { attrs: { type: "text", autocomplete: "off", spellcheck: "false", "aria-label": "Nome da máquina" } });
  const addrInput = h("input", {
    attrs: {
      type: "text",
      placeholder: "usuario@host ou ssh://usuario@host:porta",
      autocomplete: "off",
      spellcheck: "false",
      autocapitalize: "off",
      "aria-label": "Endereço",
    },
  });
  const testBtn = h("button", { cls: "btn", text: "Testar", attrs: { type: "button" } });
  const status = h("p", { cls: "msg line", attrs: { role: "status" } });
  const fingerprint = h("p", { cls: "test-fp", attrs: { hidden: "" } });
  const confirmBtn = h("button", { cls: "btn", text: "Confiar", attrs: { type: "button", hidden: "" } });
  const warn = h("div", { cls: "msg danger box", attrs: { role: "alert", hidden: "" } });
  const formErr = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const saveBtn = h("button", { cls: "btn primary", text: "Salvar", attrs: { type: "submit", disabled: "" } });
  const cancelBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });

  // O resultado do teste descreve o endereço (e o marca inválido quando falhou); o erro do formulário, o nome.
  bindError(addrInput, status, (el) => el.classList.contains("danger") && el.textContent !== "");
  bindError(nameInput, formErr);

  let okUri: string | null = null; // endereço do último teste ok
  let lastResult: AliasTest | null = null;
  let lastUri = "";

  const setStatus = (text: string, tone: "ok" | "info" | "danger" | "") => {
    status.textContent = text;
    status.className = tone ? `msg line ${tone}` : "msg line";
  };

  const setSaveEnabled = () => {
    saveBtn.disabled = okUri === null || okUri !== addrInput.value.trim();
  };

  const showResult = (r: AliasTest, uri: string) => {
    lastResult = r;
    lastUri = uri;
    okUri = r.result === "ok" ? uri : null;
    const unknown = r.result === "hostkey-unknown";
    const mismatch = r.result === "hostkey-mismatch";

    fingerprint.hidden = !unknown;
    fingerprint.textContent = unknown ? `Impressão digital: ${r.fingerprint}` : "";
    confirmBtn.hidden = !unknown;

    warn.hidden = !mismatch;
    warn.replaceChildren();
    if (mismatch) {
      warn.append(
        h("span", { text: `A identidade de ${r.host} mudou. Conexão bloqueada.` }),
        h("span", { text: HOSTKEY_HINT }),
      );
    }

    if (!nameInput.value.trim() && r.host) nameInput.value = aliasNameFromHost(r.host);
    const tone = r.result === "ok" ? "ok" : r.result === "hostkey-unknown" ? "info" : "danger";
    setStatus(testMessage(r), tone);
    setSaveEnabled();
  };

  const runTest = async (): Promise<void> => {
    const uri = addrInput.value.trim();
    formErr.textContent = "";
    if (!uri) {
      setStatus("Informe usuario@host ou ssh://usuario@host:porta", "danger");
      return;
    }
    testBtn.disabled = true;
    confirmBtn.disabled = true;
    try {
      const r = await testAlias({ uri });
      // Endereço mudou durante o teste: o resultado não vale mais e não é mostrado.
      if (isStale(uri, addrInput.value)) return;
      showResult(r, uri);
    } catch (e) {
      if (isStale(uri, addrInput.value)) return;
      okUri = null;
      setSaveEnabled();
      setStatus(errorText(e), "danger");
    } finally {
      testBtn.disabled = false;
      confirmBtn.disabled = false;
    }
  };

  addrInput.addEventListener("input", () => {
    okUri = null;
    lastResult = null;
    confirmBtn.hidden = true;
    fingerprint.hidden = true;
    warn.hidden = true;
    setStatus("", "");
    setSaveEnabled();
  });

  testBtn.addEventListener("click", () => void runTest());

  // Confiar grava a chave pinada e testa de novo sozinho.
  confirmBtn.addEventListener("click", async () => {
    if (!lastResult || lastUri !== addrInput.value.trim()) return;
    confirmBtn.disabled = true;
    try {
      await putHostKey(lastResult.hostPort, lastResult.key);
    } catch (e) {
      setStatus(errorText(e), "danger");
      confirmBtn.disabled = false;
      return;
    }
    confirmBtn.disabled = false;
    opts.onHostKeysChanged();
    await runTest();
  });

  const form = h(
    "form",
    {
      cls: "alias-form",
      on: {
        submit: async (e) => {
          e.preventDefault();
          const uri = addrInput.value.trim();
          const name = nameInput.value.trim();
          formErr.textContent = "";
          if (okUri === null || okUri !== uri) return;
          if (!name) {
            formErr.textContent = "Informe o nome da máquina.";
            return;
          }
          saveBtn.disabled = true;
          try {
            await createAlias(name, { uri });
            opts.onSaved();
          } catch (err) {
            formErr.textContent = errorText(err);
            setSaveEnabled();
          }
        },
      },
    },
    field("Endereço", addrInput),
    field("Nome", nameInput),
    h("div", { cls: "row-actions" }, testBtn),
    status,
    fingerprint,
    h("div", { cls: "row-actions" }, confirmBtn),
    warn,
    formErr,
    h("div", { cls: "row-actions" }, cancelBtn, saveBtn),
  );

  cancelBtn.addEventListener("click", () => opts.onCancel());
  setSaveEnabled();
  return h("div", { cls: "alias-box" }, form);
}
