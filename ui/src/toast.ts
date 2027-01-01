// Avisos curtos no pé da tela: "Arquivada · Desfazer", erros de uma ação que já fechou o diálogo e o
// motivo de um botão desligado. A região viva existe desde o começo (mountToasts) e só recebe avisos:
// um aviso criado junto com a própria região pode não ser lido pelo leitor de tela.
import { h } from "./dom";

export interface ToastOpts {
  action?: { label: string; run: () => void };
  // Some sozinho depois disto. Sem ms, fica até close() (quem manda é a fila do Desfazer).
  ms?: number;
  // Erro: role="alert", lido na hora.
  alert?: boolean;
  // Quem usa o teclado cai no botão da ação (o foco não pode ficar num diálogo que acabou de fechar).
  focusAction?: boolean;
  onClose?: () => void;
}

export interface Toast {
  close(): void;
}

let stack: HTMLElement | null = null;

function ensureStack(): HTMLElement {
  if (stack && stack.isConnected) return stack;
  stack = h("div", { cls: "toast-stack", attrs: { "aria-live": "polite", "aria-label": "Avisos", role: "group" } });
  document.body.append(stack);
  return stack;
}

// Cria a região viva logo no início da página.
export function mountToasts(): void {
  ensureStack();
}

// Espera os diálogos abertos fecharem (o navegador devolve o foco a quem abriu) antes de mexer no foco.
function afterDialogs(fn: () => void, tries = 30): void {
  if (!document.querySelector("dialog[open]") || tries <= 0) {
    fn();
    return;
  }
  setTimeout(() => afterDialogs(fn, tries - 1), 40);
}

// Avisos simples (sem ação) iguais não se empilham, e passando de MAX_PLAIN o mais velho sai: tocar dez vezes
// num botão desligado não cobre a tela de avisos.
const MAX_PLAIN = 3;
const plain = new Map<string, Toast>();

export function showToast(text: string, opts: ToastOpts = {}): Toast {
  if (!opts.action) {
    const same = plain.get(text);
    if (same) return same;
    if (plain.size >= MAX_PLAIN) plain.values().next().value?.close();
  }
  const host = ensureStack();
  // Para onde o foco volta quando o botão some com ele: o controle que o tinha antes de o aviso o tomar.
  let back: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const btn = opts.action
    ? h("button", { cls: "btn small toast-action", text: opts.action.label, attrs: { type: "button" } })
    : null;
  const el = h("div", { cls: "toast", attrs: opts.alert ? { role: "alert" } : {} }, h("span", { cls: "toast-text", text }), btn);

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (timer !== null) clearTimeout(timer);
    const hadFocus = el.contains(document.activeElement);
    if (plain.get(text) === toast) plain.delete(text);
    opts.onClose?.();
    // O foco estava no botão que acabou de sumir: volta para onde estava (ou para a parada de Tab do menu).
    if (hadFocus) {
      const to = back && back.isConnected ? back : document.querySelector<HTMLElement>('#ws-list [tabindex="0"]');
      to?.focus({ preventScroll: true });
    }
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || !el.isConnected) {
      el.remove();
      return;
    }
    let removed = false;
    const finish = (): void => {
      if (removed) return;
      removed = true;
      clearTimeout(leaveTimer);
      el.removeEventListener("transitionend", onEnd);
      el.remove();
    };
    const onEnd = (e: TransitionEvent): void => {
      if (e.target === el && e.propertyName === "opacity") finish();
    };
    const leaveTimer = setTimeout(finish, 180);
    el.addEventListener("transitionend", onEnd);
    el.classList.add("is-leaving");
  };
  const toast: Toast = { close };
  if (!opts.action) plain.set(text, toast);

  if (btn && opts.action) {
    const run = opts.action.run;
    btn.addEventListener("click", () => {
      close();
      run();
    });
  }
  host.append(el);
  if (opts.ms !== undefined) timer = setTimeout(close, opts.ms);
  if (btn && opts.focusAction) {
    afterDialogs(() => {
      if (closed) return;
      const a = document.activeElement;
      back = a instanceof HTMLElement && a !== document.body ? a : null;
      btn.focus({ preventScroll: true });
    });
  }
  return toast;
}
