import { describe, expect, test } from "vitest";
import { ANSI_KEYS, applyTermTheme, resolveTermTheme, TERM_FALLBACK, termTheme, trackTerm, type Themable } from "./term-theme";

// O vitest esvazia os .css importados; o arquivo é lido pelo fs do Node (como em styles.test.ts).
const modName = (m: string): string => `node:${m}`;
const fs = (await import(/* @vite-ignore */ modName("fs"))) as { readFileSync(p: URL, e: "utf8"): string };
const css = fs.readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// Leitura falsa: --ansi-N vira #0000NN (hex de N), o resto vem do mapa.
function fakeRead(extra: Record<string, string> = {}): (name: string) => string {
  const vars: Record<string, string> = {
    "--term-bg": "#16181b",
    "--term-fg": "#c9ccd1",
    "--term-cursor": "#c9ccd2",
    "--term-selection": "#3d4149",
    ...extra,
  };
  for (let i = 0; i < 16; i++) vars[`--ansi-${i}`] ??= `#0000${i.toString(16).padStart(2, "0")}`;
  return (name) => vars[name] ?? "";
}

describe("termTheme", () => {
  test("monta fundo, texto, cursor, seleção e as 16 cores ANSI das variáveis", () => {
    const t = termTheme(fakeRead());
    expect(t.background).toBe("#16181b");
    expect(t.foreground).toBe("#c9ccd1");
    expect(t.cursor).toBe("#c9ccd2");
    expect(t.cursorAccent).toBe("#16181b");
    expect(t.selectionBackground).toBe("#3d4149");
    expect(ANSI_KEYS).toEqual([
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
    ]);
    ANSI_KEYS.forEach((k, i) => expect(t[k]).toBe(`#0000${i.toString(16).padStart(2, "0")}`));
  });

  test("tira os espaços que o navegador devolve", () => {
    const t = termTheme(fakeRead({ "--term-bg": "  #101010 ", "--ansi-1": " #aa0000" }));
    expect(t.background).toBe("#101010");
    expect(t.red).toBe("#aa0000");
  });

  test("variável ausente fica de fora (o xterm usa o padrão dele)", () => {
    const t = termTheme(fakeRead({ "--term-selection": "", "--ansi-4": "   " }));
    expect("selectionBackground" in t).toBe(false);
    expect("blue" in t).toBe(false);
    expect(t.green).toBe("#000002");
  });
});

describe("applyTermTheme", () => {
  test("reaplica a todos os terminais abertos; o que fechou não recebe mais", () => {
    const a: Themable = { options: {} };
    const b: Themable = { options: {} };
    const untrackA = trackTerm(a);
    const untrackB = trackTerm(b);
    applyTermTheme(fakeRead({ "--term-bg": "#111111" }));
    expect(a.options.theme?.background).toBe("#111111");
    expect(b.options.theme?.background).toBe("#111111");

    untrackA();
    applyTermTheme(fakeRead({ "--term-bg": "#222222" }));
    expect(a.options.theme?.background).toBe("#111111");
    expect(b.options.theme?.background).toBe("#222222");
    untrackB();
  });
});

describe("resolveTermTheme (padrão quando a variável vem vazia)", () => {
  const empty = (): string => "";

  test("sem nenhuma variável (CSS ainda não carregou): o tema do Tilde, não o preto e branco do xterm", () => {
    const t = resolveTermTheme(empty);
    expect(t.background).toBe("#16181b");
    expect(t.foreground).toBe("#c9ccd1");
    expect(t.cursor).toBeTruthy();
    expect(t.cursorAccent).toBe("#16181b");
    expect(t.selectionBackground).toBeTruthy();
    ANSI_KEYS.forEach((k) => expect(t[k], k).toMatch(/^#[0-9a-f]{6}$/i));
  });

  test("variável lida vale mais que o padrão; a vazia cai no padrão, uma por uma", () => {
    const t = resolveTermTheme(fakeRead({ "--term-bg": "#111111", "--term-selection": "", "--ansi-4": "  " }));
    expect(t.background).toBe("#111111");
    expect(t.selectionBackground).toBe(TERM_FALLBACK.selectionBackground);
    expect(t.blue).toBe(TERM_FALLBACK.blue);
    expect(t.red).toBe("#000001");
  });

  test("o padrão é o mesmo do :root de styles.css (não pode ficar para trás)", () => {
    const block = /:root\s*\{([^}]*)\}/.exec(css);
    if (!block) throw new Error("styles.css sem :root");
    const vars = new Map<string, string>();
    for (const m of block[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(m[1], m[2].trim().toLowerCase());
    const css2theme = termTheme((name) => vars.get(name) ?? "");
    for (const [k, v] of Object.entries(css2theme)) expect(String(TERM_FALLBACK[k as keyof typeof TERM_FALLBACK]).toLowerCase(), k).toBe(v);
    expect(Object.keys(TERM_FALLBACK).sort()).toEqual(Object.keys(css2theme).sort());
  });

  test("applyTermTheme com leitura vazia também cai no padrão", () => {
    const a: Themable = { options: {} };
    const untrack = trackTerm(a);
    applyTermTheme(empty);
    expect(a.options.theme).toEqual(TERM_FALLBACK);
    untrack();
  });
});
