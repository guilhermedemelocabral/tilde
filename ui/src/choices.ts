// Primitivas de diálogo sem dono: lista de escolhas (menus ⋯, seletores) e a pergunta de sim ou não. Moravam em
// session-dialogs.ts, que as exportava para as Configurações, o Mural e o menu: quem só pergunta não precisa
// puxar o resto dos diálogos de tarefa.
import { errorText, h } from "./dom";
import { openDialog } from "./layout";

export interface Choice {
  label: string;
  sub?: string;
  danger?: boolean;
  disabled?: boolean;
  // Uma linha separa esta escolha da anterior (o "Encerrar…" fica à parte).
  separated?: boolean;
  // Roda ao tocar. Sucesso fecha o diálogo; erro aparece dentro dele.
  // keyboard: o foco estava neste botão por teclado (a escolha foi feita sem mouse nem toque).
  run: (via: { keyboard: boolean }) => Promise<void> | void;
}

interface ChoicesOpts {
  hint?: string;
  empty?: string;
  // Rótulo do botão que fecha (padrão "Fechar"). Uma pergunta usa "Cancelar".
  closeLabel?: string;
  // Onde o foco começa depois de carregar. Padrão: a primeira escolha (Enter faz o que o menu diz).
  // "close": fica no botão que fecha, para um Enter solto não rodar uma escolha que muda coisas.
  focus?: "first" | "close";
  // Forma do diálogo (popover.ts): "menu" (padrão) segue o gatilho no PC; "ask" é pergunta que não se desfaz:
  // no meio, com o fundo escurecido. Os dois sobem de baixo no celular.
  form?: "menu" | "ask";
}

// Diálogo com uma lista de botões e Fechar. load pode ser assíncrono (mostra "Carregando…").
export function openChoices(title: string, load: () => Promise<Choice[]> | Choice[], opts: ChoicesOpts = {}): HTMLDialogElement {
  const status = h("p", { cls: "hint", attrs: { role: "status" }, text: "Carregando…" });
  const list = h("div", { cls: "choice-list" });
  const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
  const closeBtn = h("button", { cls: "btn", text: opts.closeLabel ?? "Fechar", attrs: { type: "button" } });
  const content = h(
    "div",
    { cls: "cfg" },
    h("h2", { text: title }),
    opts.hint ? h("p", { cls: "hint", text: opts.hint }) : null,
    status,
    list,
    err,
    h("div", { cls: "row-actions" }, closeBtn),
  );
  // Menus e listas de escolha: popover preso ao gatilho no PC, folha de baixo no celular. Pergunta (form "ask"):
  // no meio com o fundo escurecido no PC, folha no celular.
  const dialog = openDialog(content, opts.form ?? "menu");
  closeBtn.addEventListener("click", () => dialog.close());

  let busy = false;
  const setBusy = (on: boolean): void => {
    for (const b of list.querySelectorAll("button")) b.disabled = on || b.dataset.off === "1";
  };

  const pick = async (c: Choice): Promise<void> => {
    if (busy) return;
    // Antes de desabilitar os botões: o que tem o foco perde-o ao ficar desabilitado.
    const a = document.activeElement;
    const keyboard = a instanceof HTMLElement && a.matches(":focus-visible");
    busy = true;
    setBusy(true);
    err.textContent = "";
    try {
      await c.run({ keyboard });
      if (dialog.open) dialog.close();
    } catch (e) {
      err.textContent = errorText(e);
    } finally {
      busy = false;
      setBusy(false);
    }
  };

  void (async () => {
    try {
      const choices = await load();
      status.hidden = true;
      if (choices.length === 0) {
        status.textContent = opts.empty ?? "Nada aqui.";
        status.hidden = false;
      }
      for (const c of choices) {
        if (c.separated) list.append(h("hr", { cls: "choice-sep", attrs: { role: "separator" } }));
        const btn = h(
          "button",
          { cls: c.danger ? "btn choice danger" : "btn choice", attrs: { type: "button" }, on: { click: () => void pick(c) } },
          h("span", { cls: "choice-label", text: c.label }),
          c.sub ? h("span", { cls: "choice-sub", text: c.sub }) : null,
        );
        if (c.disabled) {
          btn.disabled = true;
          btn.dataset.off = "1";
        }
        list.append(btn);
      }
      // As escolhas chegam depois de o diálogo abrir, então o foco inicial caiu em Fechar. Quem usa o
      // teclado precisa cair na primeira escolha (Enter faz o que o menu diz), a não ser que já tenha mexido
      // ou que o diálogo peça o foco no botão que fecha (focus: "close").
      const a = document.activeElement;
      if (opts.focus === "close") closeBtn.focus();
      else if (a === closeBtn || a === dialog) list.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    } catch (e) {
      status.hidden = true;
      err.textContent = errorText(e);
    }
  })();

  return dialog;
}

export interface ConfirmOpts {
  // Ação que não se desfaz: o botão sai em vermelho.
  danger?: boolean;
  // Rótulo do botão que confirma (padrão "Confirmar"). Diz o que acontece: "Encerrar tarefa", não "OK".
  ok?: string;
}

// Pergunta de sim ou não no próprio app (no lugar do confirm() do navegador, que bloqueia e não tem tema).
// Devolve true só com o botão que confirma; Cancelar, Esc e fechar devolvem false. O foco começa em
// Cancelar: um Enter solto nunca confirma. Não ancora em botão nenhum (form "ask"): no meio da tela, com o
// fundo escurecido, no PC; folha de baixo no celular.
export function confirmDialog(title: string, body: string, opts: ConfirmOpts = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let yes = false;
    const dialog = openChoices(
      title,
      () => [
        {
          label: opts.ok ?? "Confirmar",
          danger: opts.danger === true,
          run: () => {
            yes = true;
          },
        },
      ],
      { hint: body, closeLabel: "Cancelar", focus: "close", form: "ask" },
    );
    dialog.classList.add("confirm");
    dialog.addEventListener("close", () => resolve(yes), { once: true });
  });
}
