// O breakpoint de tela estreita mora em state.NARROW_PX (o menu cobre abaixo dele, a aba Mural some, o
// popover vira folha). O CSS não lê constante do TS: ele repete o número em @media (width < 600px). Este teste
// é o elo entre as duas cópias (achado C-P3-7): mudar uma sem a outra reprova aqui, e um segundo breakpoint de
// largura, novo no CSS ou escrito à mão no TS, também (o app tem um só).
import { describe, expect, test } from "vitest";
import { NARROW_PX } from "./state";

// O vitest esvazia os .css importados; o arquivo é lido pelo fs do Node. O tsconfig da tela não tem os tipos
// do Node: o módulo entra por import dinâmico com nome variável (como em styles.test e pubkey.test).
const modName = (m: string): string => `node:${m}`;
const fs = (await import(/* @vite-ignore */ modName("fs"))) as {
  readFileSync(p: URL, e: "utf8"): string;
  readdirSync(p: URL): string[];
};

const here = new URL("./", import.meta.url);
const noCssComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = noCssComments(fs.readFileSync(new URL("styles.css", here), "utf8"));

// Cada condição de @media do CSS que fala de largura (a sintaxe nova e a antiga), com o número em px.
function widthBreakpoints(source: string): { condition: string; px: number }[] {
  const out: { condition: string; px: number }[] = [];
  for (const m of source.matchAll(/@media\s+([^{]+)\{/g)) {
    const condition = m[1].trim();
    for (const w of condition.matchAll(/(?:min-|max-)?width\s*(?:<=?|>=?|:)\s*(-?[\d.]+)px|(-?[\d.]+)px\s*(?:<=?|>=?)\s*width/g)) {
      out.push({ condition, px: Number(w[1] ?? w[2]) });
    }
  }
  return out;
}

describe("widthBreakpoints (a leitura do CSS)", () => {
  test("acha a sintaxe de faixa e a de min-width e max-width", () => {
    expect(widthBreakpoints("@media (width < 600px) { a {} }")).toEqual([{ condition: "(width < 600px)", px: 600 }]);
    expect(widthBreakpoints("@media (max-width: 599px) and (hover: none) { a {} }").map((b) => b.px)).toEqual([599]);
    expect(widthBreakpoints("@media (min-width: 800px) { a {} }").map((b) => b.px)).toEqual([800]);
    expect(widthBreakpoints("@media (400px <= width < 900px) { a {} }").map((b) => b.px)).toEqual([400]);
  });

  test("ignora o que não é largura", () => {
    expect(widthBreakpoints("@media (pointer: coarse) { a { width: 44px } }")).toEqual([]);
    expect(widthBreakpoints("@media (prefers-reduced-motion: reduce) { a {} }")).toEqual([]);
  });
});

describe("breakpoint único", () => {
  test("o CSS tem um breakpoint de largura e ele é o NARROW_PX", () => {
    const found = widthBreakpoints(css);
    expect(found.length, "nenhum @media de largura no CSS").toBeGreaterThan(0);
    for (const b of found) expect(b.px, `@media ${b.condition}`).toBe(NARROW_PX);
  });

  test("o CSS usa a forma (width < NARROW_PX px): abaixo do limite, não até ele", () => {
    expect(css).toContain(`@media (width < ${NARROW_PX}px)`);
  });

  // Nenhum módulo da tela escreve o limite à mão: todos leem state.NARROW_PX (um matchMedia com número solto,
  // ou innerWidth comparado com um literal, seria uma terceira cópia).
  test("nenhum módulo do TS repete o limite fora de state.ts", () => {
    const files = fs.readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "state.ts");
    expect(files.length).toBeGreaterThan(10);
    const code = (f: string): string =>
      fs
        .readFileSync(new URL(f, here), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
    for (const f of files) {
      const src = code(f);
      for (const m of src.matchAll(/matchMedia\(\s*([`'"])([^`'"]*)\1/g)) {
        const widths = widthBreakpoints(`@media ${m[2]} {`);
        expect(widths, `${f}: matchMedia com largura escrita à mão (use NARROW_PX)`).toEqual([]);
      }
      expect(/(?:innerWidth|clientWidth|viewportWidth|width)\s*(?:<|>=)\s*\d{3,}\b/.test(src), `${f}: largura comparada com um literal`).toBe(false);
    }
  });

  test("o TS pede o limite ao CSS pela mesma conta: matchMedia(`(width < ${NARROW_PX}px)`)", () => {
    for (const f of ["main.ts", "menu-controls.ts"]) {
      const src = fs.readFileSync(new URL(f, here), "utf8");
      expect(src, f).toContain("(width < ${NARROW_PX}px)");
    }
  });
});
