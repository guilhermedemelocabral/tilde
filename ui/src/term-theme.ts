// Cores do xterm lidas das variáveis CSS (styles.css, :root). O terminal fica escuro em todos os temas;
// applyTermTheme() reaplica a cor a cada terminal aberto (o principal e os quadros do Mural).
import type { ITheme } from "@xterm/xterm";

export type ReadVar = (name: string) => string;

// Contraste mínimo que o xterm garante a cada letra contra o fundo dela (WCAG AA). Vale para as cores
// 256 e RGB que os programas pedem; a paleta ANSI já passa disso sozinha.
export const MIN_CONTRAST = 4.5;

// Ordem das 16 cores ANSI no ITheme do xterm: --ansi-0 é black, --ansi-15 é brightWhite.
export const ANSI_KEYS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const satisfies readonly (keyof ITheme)[];

// Tema do xterm a partir de uma leitura de variável. Variável vazia fica de fora (resolveTermTheme põe o
// padrão do Tilde no lugar).
export function termTheme(read: ReadVar): ITheme {
  const theme: ITheme = {};
  const set = (key: keyof ITheme, name: string): void => {
    const v = read(name).trim();
    if (v !== "") (theme as Record<string, string>)[key] = v;
  };
  set("background", "--term-bg");
  set("foreground", "--term-fg");
  set("cursor", "--term-cursor");
  set("cursorAccent", "--term-bg"); // a letra debaixo do cursor de bloco, na cor do fundo
  set("selectionBackground", "--term-selection");
  ANSI_KEYS.forEach((key, i) => set(key, `--ansi-${i}`));
  return theme;
}

// Padrão quando a variável vem vazia (a folha de estilo ainda não carregou, ou o :root perdeu o token):
// os mesmos valores do :root de styles.css, que term-theme.test.ts compara. Sem ele, a chave some e o
// xterm cai no preto e branco dele, que destoa de toda a tela.
export const TERM_FALLBACK: ITheme = {
  background: "#16181b",
  foreground: "#c9ccd1",
  cursor: "#c9ccd1",
  cursorAccent: "#16181b",
  selectionBackground: "#3d4149",
  black: "#2c2e31",
  red: "#c68e88",
  green: "#83aa84",
  yellow: "#b29b6c",
  blue: "#81a1ca",
  magenta: "#b88fb3",
  cyan: "#67acb0",
  white: "#c2c4c8",
  brightBlack: "#898c91",
  brightRed: "#e4b3ae",
  brightGreen: "#aacbaa",
  brightYellow: "#d2bf97",
  brightBlue: "#a8c3e7",
  brightMagenta: "#d7b4d3",
  brightCyan: "#95cdd0",
  brightWhite: "#e9ebee",
};

// Tema final: o que as variáveis dão, e o padrão do Tilde em cada chave que vier vazia.
export function resolveTermTheme(read: ReadVar): ITheme {
  return { ...TERM_FALLBACK, ...termTheme(read) };
}

// O que applyTermTheme precisa de um terminal (o Terminal do xterm serve).
export interface Themable {
  options: { theme?: ITheme };
}

const open = new Set<Themable>();

// Registra um terminal aberto; a função devolvida tira o registro (chame ao descartar o terminal).
export function trackTerm(t: Themable): () => void {
  open.add(t);
  return () => {
    open.delete(t);
  };
}

// Leitura das variáveis no :root da página.
export function rootVar(): ReadVar {
  const cs = getComputedStyle(document.documentElement);
  return (name) => cs.getPropertyValue(name);
}

// Tema de agora, lido da página: usado ao criar cada terminal.
export function currentTermTheme(): ITheme {
  return resolveTermTheme(rootVar());
}

// Reaplica o tema a todos os terminais abertos (para a troca de tema da parte 4).
export function applyTermTheme(read: ReadVar = rootVar()): void {
  const theme = resolveTermTheme(read);
  for (const t of open) t.options.theme = theme;
}
