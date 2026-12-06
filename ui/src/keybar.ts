// Barra de teclas embaixo do terminal: teclas que o teclado de celular não tem.
// Funções puras (keyBytes, applyMods) e a montagem dos botões (mountKeybar).
import { h } from "./dom";
import { glyph, ICON_CLIP } from "./icons";

export type Mods = { ctrl: boolean; alt: boolean };

// Quatro grupos, na ordem em que o dedo os alcança: o que um TUI usa o tempo todo vem primeiro (Esc, Tab,
// Ctrl, as setas e Enter: 8 teclas, que cabem na primeira tela a 360 px), depois Alt e os símbolos, e a
// navegação de página por último. A barra põe uma divisória entre os grupos (mountKeybar).
export const KEY_GROUPS = [
  ["Esc", "Tab", "Ctrl"],
  ["←", "↓", "↑", "→", "Enter"],
  ["Alt", "/", "~", "|", "-"],
  ["Home", "End", "PgUp", "PgDn"],
] as const;

export const KEYS: readonly string[] = KEY_GROUPS.flat();

// Marcadores da ordem da barra: divisória entre grupos e as ações, que não são teclas (não mandam byte nenhum
// por si): colar da área de transferência do aparelho, copiar da tela e o clipe (enviar imagem).
export const SEP = "";
export const PASTE = "paste";
export const COPY = "copy";
export const ATTACH = "attach";
export const PASTE_LABEL = "Colar";
export const PASTE_TITLE = "Colar da área de transferência";
export const COPY_LABEL = "Copiar";
export const COPY_TITLE = "Copiar texto ou link da tela";
export const ATTACH_LABEL = "Enviar imagem";

// As ações na ordem em que aparecem: colar e copiar são o que mais se usa no celular, e vêm antes do clipe.
export const ACTIONS: readonly string[] = [PASTE, COPY, ATTACH];

// Ordem da barra: os grupos com divisórias. As ações vêm logo depois de Enter, num grupo só delas: ficam perto
// do começo (no celular fechado a barra rola) sem tirar da primeira tela as 8 teclas que um TUI usa.
export function keybarOrder(actions: readonly string[]): string[] {
  const out: string[] = [];
  KEY_GROUPS.forEach((g, i) => {
    if (i > 0) out.push(SEP);
    if (i === 2 && actions.length > 0) out.push(...actions, SEP);
    out.push(...g);
  });
  return out;
}

// Bytes que a tecla envia. appCursor: o programa pediu modo de cursor de aplicação (DECCKM).
export function keyBytes(key: string, appCursor: boolean): string {
  switch (key) {
    case "Esc":
      return "\x1b";
    case "Tab":
      return "\t";
    case "Enter":
      return "\r";
    case "←":
      return appCursor ? "\x1bOD" : "\x1b[D";
    case "→":
      return appCursor ? "\x1bOC" : "\x1b[C";
    case "↑":
      return appCursor ? "\x1bOA" : "\x1b[A";
    case "↓":
      return appCursor ? "\x1bOB" : "\x1b[B";
    case "Home":
      return appCursor ? "\x1bOH" : "\x1b[H";
    case "End":
      return appCursor ? "\x1bOF" : "\x1b[F";
    case "PgUp":
      return "\x1b[5~";
    case "PgDn":
      return "\x1b[6~";
    case "Ctrl":
    case "Alt":
      return "";
    default:
      return key;
  }
}

// Ctrl sobre um caractere: letras, [ \ ] ^ _ @ viram controle; ? é DEL; espaço é NUL.
function ctrlChar(d: string): string {
  if (d.length !== 1) return d;
  if (d === " ") return "\x00";
  if (d === "?") return "\x7f";
  const c = d.toUpperCase().charCodeAt(0);
  if (c >= 0x40 && c <= 0x5f) return String.fromCharCode(c & 0x1f);
  return d;
}

// Aplica Ctrl/Alt armados ao próximo dado. Qualquer dado consome os dois (valem para uma tecla só).
export function applyMods(data: string, mods: Mods): { out: string; mods: Mods } {
  if (!mods.ctrl && !mods.alt) return { out: data, mods };
  let out = data;
  if (mods.ctrl) out = ctrlChar(out);
  if (mods.alt) out = "\x1b" + out;
  return { out, mods: { ctrl: false, alt: false } };
}

// Dado que não é tecla digitada: resposta do tmux (mouse), colagem entre marcadores, resposta de
// consulta do terminal. Começa com ESC e tem mais de um caractere. Não consome Ctrl/Alt armados.
export function isNonKeystroke(data: string): boolean {
  return data.length > 1 && data.startsWith("\x1b");
}

// Toque ou arrasto da barra de teclas: menos de TAP_SLOP_PX de deslocamento e sem pointercancel.
export const TAP_SLOP_PX = 8;

export function isTap(dx: number, dy: number, cancelled: boolean): boolean {
  return !cancelled && Math.hypot(dx, dy) < TAP_SLOP_PX;
}

// A tecla age no fim do toque (pointerup). O click que o navegador manda depois é do mesmo gesto e leva a hora
// dele: medido em 21/11, 0 ms de diferença na WebView do Android e 1 ms no Chromium 145. GHOST_CLICK_MS fica
// muito abaixo do tempo de um segundo toque de verdade. O detail do click não serve de critério: na WebView, com
// o pointerdown segurado, ele veio 0, veio 1 e houve toque sem click nenhum.
export const GHOST_CLICK_MS = 50;

// clickAt: timeStamp do click. pointerEndAt: timeStamp do fim do último gesto de ponteiro numa tecla (pointerup
// ou pointercancel); null sem gesto. Click sem gesto antes vem do teclado, do leitor de tela ou de .click().
export function isGhostClick(clickAt: number, pointerEndAt: number | null): boolean {
  return pointerEndAt !== null && clickAt >= pointerEndAt && clickAt - pointerEndAt < GHOST_CLICK_MS;
}

// Quais bordas da barra têm teclas escondidas além delas (o degradê só aparece onde há o que rolar).
// Sub-pixel de arredondamento (EDGE_EPS) não conta como tecla escondida.
const EDGE_EPS = 1;

export function scrollFades(scrollLeft: number, clientWidth: number, scrollWidth: number): { left: boolean; right: boolean } {
  return {
    left: scrollLeft > EDGE_EPS,
    right: scrollLeft + clientWidth < scrollWidth - EDGE_EPS,
  };
}

export const KEYBAR_LABEL = "Teclas do terminal";

export interface KeybarOpts {
  // Entrega bytes ao terminal (o mesmo caminho da digitação).
  send(data: string): void;
  appCursor(): boolean;
  // Devolve o foco ao terminal depois de tocar numa tecla.
  focus(): void;
  // Toque no clipe: abre o seletor de imagens (term-image.ts). Sem isto a barra não mostra o clipe.
  attach?(): void;
  // Toque em Colar: digita no terminal o texto da área de transferência do aparelho (term-paste.ts).
  paste?(): void;
  // Toque em Copiar: abre o painel com o texto e os links da tela (copy-panel.ts).
  copy?(): void;
}

export interface Keybar {
  // Passa um dado (digitação ou tecla) pelos modificadores armados e devolve o que deve ser enviado.
  consume(data: string): string;
  // Dado digitado no terminal (onData): modificadores valem só para tecla, não para respostas e colagens.
  typed(data: string): string;
  // Desarma Ctrl e Alt (troca de aba).
  reset(): void;
}

export function mountKeybar(el: HTMLElement, opts: KeybarOpts): Keybar {
  el.setAttribute("role", "toolbar");
  el.setAttribute("aria-label", KEYBAR_LABEL);
  let mods: Mods = { ctrl: false, alt: false };
  const buttons = new Map<string, HTMLButtonElement>();

  const paint = (): void => {
    for (const [k, b] of buttons) {
      const armed = (k === "Ctrl" && mods.ctrl) || (k === "Alt" && mods.alt);
      b.classList.toggle("armed", armed);
      if (k === "Ctrl" || k === "Alt") b.setAttribute("aria-pressed", String(armed));
    }
  };

  const consume = (data: string): string => {
    const r = applyMods(data, mods);
    if (r.mods.ctrl !== mods.ctrl || r.mods.alt !== mods.alt) {
      mods = r.mods;
      paint();
    }
    return r.out;
  };

  const typed = (data: string): string => (isNonKeystroke(data) ? data : consume(data));

  const press = (key: string): void => {
    if (key === "Ctrl") {
      mods = { ...mods, ctrl: !mods.ctrl };
      paint();
    } else if (key === "Alt") {
      mods = { ...mods, alt: !mods.alt };
      paint();
    } else {
      opts.send(consume(keyBytes(key, opts.appCursor())));
    }
    opts.focus();
  };

  // Botão dispara no pointerup, só se o dedo não arrastou (arrasto rola a barra) e não houve pointercancel.
  // preventDefault no pointerdown: o toque não tira o foco do terminal.
  // O click do mesmo gesto de um toque numa tecla (isGhostClick) é engolido antes de chegar a qualquer elemento.
  // Na própria tecla ele repetiria a ação (colar duas vezes); num botão do diálogo que a tecla acabou de abrir
  // (Copiar, a caixa de colar), apertaria o botão sem ninguém tocar nele.
  let pointerEndAt: number | null = null;
  document.addEventListener(
    "click",
    (e) => {
      if (!isGhostClick(e.timeStamp, pointerEndAt)) return;
      pointerEndAt = null;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true },
  );

  const onTap = (b: HTMLButtonElement, run: () => void): void => {
    let down: { id: number; x: number; y: number } | null = null;
    let cancelled = false;
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      down = { id: e.pointerId, x: e.clientX, y: e.clientY };
      cancelled = false;
    });
    b.addEventListener("pointerup", (e) => {
      if (!down || e.pointerId !== down.id) return;
      const tap = isTap(e.clientX - down.x, e.clientY - down.y, cancelled);
      down = null;
      pointerEndAt = e.timeStamp;
      if (tap) run();
    });
    b.addEventListener("pointercancel", (e) => {
      cancelled = true;
      down = null;
      pointerEndAt = e.timeStamp;
    });
    // Teclado e leitor de tela: o botão só recebe o click (sem pointerdown/up). O click de um gesto de ponteiro
    // não chega aqui: foi engolido acima.
    b.addEventListener("click", () => run());
  };

  // Nodos na ordem da barra (keybarOrder): teclas, o clipe e as divisórias entre os grupos. Dezessete botões do
  // mesmo tamanho, sem grupo, se lêem como parede.
  const nodes: Node[] = [];
  const { attach, paste, copy } = opts;
  const run: Record<string, (() => void) | undefined> = { [PASTE]: paste, [COPY]: copy, [ATTACH]: attach };
  for (const k of keybarOrder(ACTIONS.filter((a) => run[a] !== undefined))) {
    if (k === SEP) {
      nodes.push(h("span", { cls: "key-sep", attrs: { "aria-hidden": "true" } }));
      continue;
    }
    if (k === ATTACH && attach) {
      const b = h("button", { cls: "key key-attach", attrs: { type: "button", "aria-label": ATTACH_LABEL, title: ATTACH_LABEL } });
      b.append(glyph(ICON_CLIP, "key-icon"));
      onTap(b, () => attach());
      nodes.push(b);
      continue;
    }
    if (k === PASTE && paste) {
      const b = h("button", { cls: "key", text: PASTE_LABEL, attrs: { type: "button", title: PASTE_TITLE, "data-action": PASTE } });
      onTap(b, () => paste());
      nodes.push(b);
      continue;
    }
    if (k === COPY && copy) {
      const b = h("button", { cls: "key", text: COPY_LABEL, attrs: { type: "button", title: COPY_TITLE, "data-action": COPY } });
      onTap(b, () => copy());
      nodes.push(b);
      continue;
    }
    const b = h("button", { cls: "key", text: k, attrs: { type: "button", "data-key": k } });
    onTap(b, () => press(k));
    buttons.set(k, b);
    nodes.push(b);
  }
  el.replaceChildren(...nodes);
  paint();

  // Roving tabindex (WAI-ARIA toolbar): a barra inteira é 1 parada de Tab; ←/→/Home/End andam entre as teclas.
  const allBtns = (): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const syncStop = (pick?: HTMLButtonElement): void => {
    const list = allBtns();
    if (list.length === 0) return;
    const target = pick ?? list.find((b) => b.tabIndex === 0) ?? list[0];
    for (const b of list) {
      const want = b === target ? 0 : -1;
      if (b.tabIndex !== want) b.tabIndex = want;
    }
  };
  syncStop();
  el.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLButtonElement) syncStop(e.target);
  });
  el.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const list = allBtns();
    if (list.length === 0) return;
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (e.key === "ArrowRight") next = i < 0 ? 0 : (i + 1) % list.length;
    else if (e.key === "ArrowLeft") next = i <= 0 ? list.length - 1 : i - 1;
    else if (e.key === "Home") next = 0;
    else next = list.length - 1;
    e.preventDefault();
    syncStop(list[next]);
    list[next]?.focus();
  });

  // Degradê nas bordas com teclas escondidas (classes .fade-l e .fade-r, usadas só pelo CSS).
  const fades = (): void => {
    const f = scrollFades(el.scrollLeft, el.clientWidth, el.scrollWidth);
    el.classList.toggle("fade-l", f.left);
    el.classList.toggle("fade-r", f.right);
  };
  el.addEventListener("scroll", fades, { passive: true });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(fades).observe(el);
  fades();

  return {
    consume,
    typed,
    reset() {
      mods = { ctrl: false, alt: false };
      paint();
    },
  };
}

// --- quando a barra de teclas existe ---
// Ela serve ao teclado que não tem Esc, Ctrl nem setas. No teclado completo ela come 41 px de
// terminal por teclas que já estão debaixo dos dedos, e no celular esconde metade atrás do scroll.
// A regra é só do CSS (styles.css, testada em styles.test.ts): main.ts põe o modo em .app[data-keys];
// "auto" some com hover e ponteiro fino, "always" fica sempre, "never" some sempre.
export type KeybarMode = "auto" | "always" | "never";
const MODE_KEY = "pier.keys";

// Storage pode estar bloqueado: aí vale o padrão (auto).
export function loadKeybarMode(st: Storage | null): KeybarMode {
  let v: string | null = null;
  try {
    v = st?.getItem(MODE_KEY) ?? null;
  } catch {
    v = null;
  }
  return v === "always" || v === "never" ? v : "auto";
}

export function saveKeybarMode(st: Storage | null, mode: KeybarMode): void {
  try {
    st?.setItem(MODE_KEY, mode);
  } catch {
    // sem armazenamento: a escolha vale só nesta página
  }
}
