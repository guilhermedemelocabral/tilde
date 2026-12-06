// Montagem de DOM sem innerHTML: textos de servidor e do usuário entram só por textContent.

export type Child = Node | string | null | undefined | false;

export interface HOpts {
  cls?: string;
  text?: string;
  attrs?: Record<string, string>;
  on?: Record<string, (e: Event) => void>;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: HOpts = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (opts.cls) el.className = opts.cls;
  if (opts.text !== undefined) el.textContent = opts.text;
  for (const [k, v] of Object.entries(opts.attrs ?? {})) el.setAttribute(k, v);
  for (const [ev, fn] of Object.entries(opts.on ?? {})) el.addEventListener(ev, fn);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

// Troca os filhos de parent por before + keep + after sem tirar keep do lugar. Uma região viva (role=status
// ou alert) que sai do DOM e volta é um elemento novo para o leitor de tela: a mensagem nova pode não ser lida.
export function replaceAround(parent: HTMLElement, keep: HTMLElement, before: Node[], after: Node[] = []): void {
  if (keep.parentNode !== parent) {
    parent.replaceChildren(...before, keep, ...after);
    return;
  }
  while (parent.firstChild && parent.firstChild !== keep) parent.firstChild.remove();
  while (keep.nextSibling) keep.nextSibling.remove();
  keep.before(...before);
  keep.after(...after);
}

let errSeq = 0;

// Liga a mensagem de erro de um campo ao controle: aria-describedby fixo, e aria-invalid enquanto a
// mensagem tem texto (isError muda esse critério). A mensagem é reescrita por textContent em muitos
// lugares; um observador marca o aria-invalid sem que cada um deles precise saber disso.
export function bindError(control: HTMLElement, err: HTMLElement, isError: (el: HTMLElement) => boolean = (el) => el.textContent !== ""): void {
  if (!err.id) err.id = `err-${++errSeq}`;
  const ids = (control.getAttribute("aria-describedby") ?? "").split(" ").filter((x) => x !== "" && x !== err.id);
  control.setAttribute("aria-describedby", [...ids, err.id].join(" "));
  const sync = (): void => {
    if (isError(err)) control.setAttribute("aria-invalid", "true");
    else control.removeAttribute("aria-invalid");
  };
  sync();
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(sync).observe(err, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  }
}

// Campo com rótulo: o <label> envolve o texto e o controle; a dica ou erro fica fora dele.
// Um erro de campo (a mensagem com role=alert) abaixo dele fica ligado ao controle (bindError).
export function field(label: string, control: HTMLElement, below?: HTMLElement): HTMLDivElement {
  if (below?.getAttribute("role") === "alert") bindError(control, below);
  return h("div", { cls: "field" }, h("label", { cls: "field-label" }, h("span", { text: label }), control), below);
}

export function errorText(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return "Falha inesperada.";
}
