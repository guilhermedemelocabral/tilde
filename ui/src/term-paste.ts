// Colar pelo toque: a tecla Colar da barra (o teclado do celular não tem Ctrl+V). O texto vem da área de
// transferência do aparelho (device.ts). Onde a página não pode lê-la (http fora do aplicativo, permissão
// negada), abre a caixa de colar: um campo de verdade, em que o colar do próprio aparelho funciona.
import { pageReadEnv, readClipboard } from "./device";
import { field, h } from "./dom";
import { openDialog } from "./layout";
import { showToast } from "./toast";

export const CLIPBOARD_EMPTY = "A área de transferência está vazia.";
export const PASTE_BOX_TITLE = "Colar no terminal";
export const PASTE_BOX_HINT = "Aqui a página não lê a área de transferência. Cole no campo e confirme.";

// paste digita o texto no terminal como colagem (com os marcadores, se o programa pediu).
export async function pasteFromDevice(paste: (text: string) => void): Promise<void> {
  const text = await readClipboard(pageReadEnv());
  if (text === null) {
    openPasteBox(paste);
    return;
  }
  if (text === "") {
    showToast(CLIPBOARD_EMPTY, { ms: 2500 });
    return;
  }
  paste(text);
}

export function openPasteBox(paste: (text: string) => void): HTMLDialogElement {
  const area = h("textarea", {
    cls: "paste-area",
    attrs: { rows: "4", autocapitalize: "off", autocorrect: "off", autocomplete: "off", spellcheck: "false" },
  });
  const send = h("button", { cls: "btn primary", text: PASTE_BOX_TITLE, attrs: { type: "submit" } });
  const cancel = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const form = h(
    "form",
    { cls: "cfg" },
    h("h2", { text: PASTE_BOX_TITLE }),
    field("Texto", area, h("p", { cls: "hint", text: PASTE_BOX_HINT })),
    h("div", { cls: "row-actions" }, cancel, send),
  );
  const dialog = openDialog(form);
  cancel.addEventListener("click", () => dialog.close());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = area.value;
    // Fecha antes de digitar: o foco volta ao terminal, e a colagem cai nele.
    dialog.close();
    if (text !== "") paste(text);
  });
  area.focus();
  return dialog;
}
