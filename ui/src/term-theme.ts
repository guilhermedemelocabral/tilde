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
  background: "#131210",
  foreground: "#d5cfc6",
  cursor: "#efeae2",
  cursorAccent: "#131210",
  selectionBackground: "#39342d",
  black: "#2c2926",
  red: "#c89087",
  green: "#8bae8a",
  yellow: "#bca272",
  blue: "#86a6ca",
  magenta: "#bc92b4",
  cyan: "#6faeae",
  white: "#c8c3ba",
  brightBlack: "#8e8980",
  brightRed: "#e5b5ad",
  brightGreen: "#b0ceb0",
  brightYellow: "#d8c49b",
  brightBlue: "#acc6e5",
  brightMagenta: "#dab7d4",
  brightCyan: "#9ad0cf",
  brightWhite: "#ede9e1",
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
