// Painel Copiar: a tecla Copiar da barra. No toque, arrastar o dedo no terminal rola a tela, e o programa fica
// com o toque longo; não há como selecionar ali. O painel mostra o texto da tela num bloco comum, em que a seleção
// e o copiar do próprio aparelho funcionam, e lista os links da tela (inclusive a URL que o programa quebrou em
// fileiras) com Abrir e Copiar.
import { COPIED, copyText, pageCopyEnv } from "./clipboard";
import { openExternal, pageOpenEnv } from "./device";
import { h } from "./dom";
import { openDialog } from "./layout";
import { findScreenLinks, linkLabel, loginReturnHint, screenText, uniqueUrls } from "./screen-links";
import { showToast } from "./toast";

export const COPY_PANEL_TITLE = "Copiar da tela";
export const COPY_ALL = "Copiar tudo";
export const COPY_PANEL_HINT = "Para copiar só um trecho, selecione no texto.";
export const COPY_PANEL_FAILED = "Não consegui copiar. Selecione o texto e use o copiar do aparelho.";
export const OPEN_FAILED = "Não consegui abrir o navegador. Copie o link e abra por lá.";
// Caracteres do endereço à vista na linha do link (o inteiro vai no title e é o que se copia).
const LABEL_MAX = 44;

export interface CopyPanel {
  dialog: HTMLDialogElement;
  // Lê a tela de novo (ela mudou de tamanho com o painel aberto e o programa redesenhou). Sem mudança no texto e
  // nos links, o painel fica como está.
  update(rows: string[], cols: number): void;
}

// rows: o texto de cada fileira da tela agora. cols: a largura do terminal em colunas.
export function openCopyPanel(rows: string[], cols: number): CopyPanel {
  let text = "";
  let urls: string[] = [];
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const close = h("button", { cls: "btn", text: "Fechar", attrs: { type: "button" } });
  const all = h("button", { cls: "btn primary", text: COPY_ALL, attrs: { type: "button" } });
  const list = h("ul", { cls: "cfg-list", attrs: { "aria-label": "Links na tela" } });
  // tabindex: o bloco rola com o teclado e a seleção por teclado começa nele. role: sem papel o nome não vale
  // (e o leitor de tela continua lendo o texto de dentro).
  const pre = h("pre", { cls: "copy-text", attrs: { tabindex: "0", role: "group", "aria-label": "Texto da tela" } });

  function item(url: string): HTMLElement {
    const label = linkLabel(url, LABEL_MAX);
    const open = h("button", { cls: "btn small", text: "Abrir", attrs: { type: "button", "aria-label": `Abrir ${label}` } });
    const copy = h("button", { cls: "btn small", text: "Copiar", attrs: { type: "button", "aria-label": `Copiar o link ${label}` } });
    open.addEventListener("click", () => {
      if (openExternal(url, pageOpenEnv())) dialog.close();
      else err.textContent = OPEN_FAILED;
    });
    copy.addEventListener("click", () => void copyAndClose(url));
    // O link de login que volta para a máquina da tarefa leva o aviso na própria linha, antes de a pessoa abrir.
    const hint = loginReturnHint(url);
    const note = hint !== null ? h("p", { cls: "hint copy-link-note", text: hint }) : null;
    return h("li", { cls: "cfg-item" }, h("span", { cls: "cfg-item-main copy-link", text: label, attrs: { title: url } }), open, copy, note);
  }

  function fill(nextRows: string[], nextCols: number): void {
    const nextText = screenText(nextRows);
    const nextUrls = uniqueUrls(findScreenLinks(nextRows, nextCols));
    if (nextText !== text) {
      text = nextText;
      pre.textContent = text;
      all.disabled = text === "";
    }
    if (nextUrls.length !== urls.length || nextUrls.some((u, i) => u !== urls[i])) {
      urls = nextUrls;
      list.replaceChildren(...urls.map(item));
      list.hidden = urls.length === 0;
    }
  }

  list.hidden = true;
  fill(rows, cols);
  const body = h(
    "div",
    { cls: "cfg" },
    h("h2", { text: COPY_PANEL_TITLE }),
    list,
    pre,
    h("p", { cls: "hint", text: COPY_PANEL_HINT }),
    err,
    h("div", { cls: "row-actions" }, close, all),
  );
  const dialog = openDialog(body);
  dialog.classList.add("wide");
  // O foco começa em Fechar, o lado seguro: o primeiro botão do painel é o Abrir de um endereço que veio do
  // texto da tela, e um Enter solto não pode abri-lo.
  close.focus();

  // O aviso "Copiado." sai depois de o painel fechar: o foco já voltou ao terminal.
  async function copyAndClose(value: string): Promise<void> {
    if (await copyText(value, pageCopyEnv(dialog))) {
      dialog.close();
      showToast(COPIED, { ms: 1500 });
    } else {
      err.textContent = COPY_PANEL_FAILED;
    }
  }

  close.addEventListener("click", () => dialog.close());
  all.addEventListener("click", () => void copyAndClose(text));
  return { dialog, update: fill };
}
