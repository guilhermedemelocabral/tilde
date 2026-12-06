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

// Dica da barra do ampliado (wall.ts).
export const ZOOM_HINT = `Esc volta ao Mural · ${EXIT_CHORD} sai do terminal`;

// O que o leitor de tela lê junto com o campo do terminal (aria-description no textarea do xterm).
export const EXIT_DESCRIPTION = `${EXIT_CHORD} sai do terminal`;

// Dica do estado vazio (layout.ts, spec §4.2): avisa antes de se entrar num terminal. Só aparece com teclado e
// mouse (styles.css a esconde no toque).
export const EMPTY_HINT = `No terminal, ${EXIT_CHORD} devolve o teclado ao menu.`;
