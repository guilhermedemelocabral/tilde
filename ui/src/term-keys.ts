// Regras de teclado dos terminais (principal e quadros), sem DOM. O terminal prende o teclado: Tab, Shift+Tab
// e Esc vão para o programa. A saída é um acorde reservado, Ctrl+Shift+M, que o xterm não repassa ao pty.

export interface KeyLike {
  type: string; // keydown, keypress ou keyup: o xterm entrega os três ao gancho
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

// exit: tira o foco do terminal. paste: deixa o navegador colar (o xterm mandaria ^V e cancelaria a colagem).
// copy: deixa o navegador copiar a seleção do xterm (sem isso Ctrl+C manda ^C). swallow: o mesmo acorde em
// keyup/keypress, que não pode chegar ao pty. pass: o xterm trata como sempre.
export type TermKeyAction = "exit" | "paste" | "copy" | "swallow" | "pass";

export const EXIT_CHORD = "Ctrl+Shift+M";

// Ctrl+letra sem Shift, Alt nem Meta (Ctrl+Shift+V e Ctrl+Shift+C ficam com o navegador e o xterm).
const ctrlOnly = (e: KeyLike, letter: string): boolean =>
  e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === letter;

// hasSelection: o xterm tem texto selecionado (Shift+arrasto, já que o tmux fica com o arrasto simples).
export function termKeyAction(e: KeyLike, hasSelection = false): TermKeyAction {
  const down = e.type === "keydown";
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "m") return down ? "exit" : "swallow";
  if (ctrlOnly(e, "v")) return down ? "paste" : "swallow";
  if (hasSelection && ctrlOnly(e, "c")) return down ? "copy" : "swallow";
  return "pass";
}

export type AppShortcut =
  | { kind: "quick-switch" }
  | { kind: "new-task" }
  | { kind: "new-here" }
  | { kind: "close-tab" }
  | { kind: "wall" }
  | { kind: "search" }
  | { kind: "next-waiting" }
  | { kind: "tab-prev" }
  | { kind: "tab-next" }
  | { kind: "tab"; index: number }; // 0..8 para Alt+1..Alt+9

// Atalhos globais que funcionam dentro e fora do terminal. Sempre sem Meta e sem interferir em
// bash/readline (Alt+B/F/D, Ctrl+K/C/W/R).
export function appShortcut(e: KeyLike): AppShortcut | null {
  if (e.metaKey) return null;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && e.shiftKey && !e.altKey && k === "k") return { kind: "quick-switch" };
  if (!e.altKey || e.ctrlKey || e.shiftKey) return null;
  if (k === "k") return { kind: "quick-switch" };
  if (k === "n") return { kind: "new-task" };
  if (k === "t") return { kind: "new-here" };
  if (k === "w") return { kind: "close-tab" };
  if (k === "m" || k === "0") return { kind: "wall" };
  if (k === "/") return { kind: "search" };
  if (k === "u") return { kind: "next-waiting" };
  if (k === "[") return { kind: "tab-prev" };
  if (k === "]") return { kind: "tab-next" };
  if (k >= "1" && k <= "9") return { kind: "tab", index: Number(k) - 1 };
  return null;
}

// Dica da barra do ampliado (wall.ts).
export const ZOOM_HINT = `Esc volta ao Mural · ${EXIT_CHORD} sai do terminal`;

// O que o leitor de tela lê junto com o campo do terminal (aria-description no textarea do xterm).
export const EXIT_DESCRIPTION = `${EXIT_CHORD} sai do terminal`;

// Dica do estado vazio (layout.ts, spec §4.2): avisa antes de se entrar num terminal. Só aparece com teclado e
// mouse (styles.css a esconde no toque).
export const EMPTY_HINT = `No terminal, ${EXIT_CHORD} devolve o teclado ao menu.`;
