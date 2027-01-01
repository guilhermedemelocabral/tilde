// Regras de cor lidas do próprio styles.css: paleta ANSI do terminal, contraste dos tokens e
// movimento reduzido. As razões são as do WCAG 2.x (luminância relativa do sRGB).
import { describe, expect, test } from "vitest";
import { KEY_GROUPS } from "./keybar";
import { TILE_CHROME_H, TILE_CHROME_H_COARSE, TILE_CHROME_W, WALL_BAR_H, WALL_BAR_H_COARSE, WALL_GRID_GAP } from "./wall-fit";

// O vitest esvazia os .css importados (até com ?raw); o arquivo é lido pelo fs do Node. O tsconfig da
// tela não tem os tipos do Node: o módulo entra por import dinâmico com nome variável (como em pubkey.test).
const modName = (m: string): string => `node:${m}`;
const fs = (await import(/* @vite-ignore */ modName("fs"))) as { readFileSync(p: URL, e: "utf8"): string; readdirSync(p: URL): string[] };
const css = fs.readFileSync(new URL("./styles.css", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

// Variáveis do primeiro bloco :root (o tema de hoje).
function rootVars(): Map<string, string> {
  const block = /:root\s*\{([^}]*)\}/.exec(noComments);
  if (!block) throw new Error("styles.css sem :root");
  const vars = new Map<string, string>();
  for (const m of block[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(m[1], m[2].trim());
  return vars;
}

const VARS = rootVars();

function hexVar(name: string): string {
  const v = VARS.get(name);
  if (v === undefined || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`${name} não é #rrggbb: ${v}`);
  return v;
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
}

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Croma do OKLCH (0 = cinza). Os tons saturados do xterm padrão ficam entre 0,14 e 0,20.
function chroma(hex: string): number {
  const [r, g, b] = channels(hex).map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return Math.hypot(A, B);
}

describe("contrast (WCAG)", () => {
  test("branco sobre preto dá 21 e cor igual dá 1", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#131210", "#131210")).toBe(1);
  });
});

describe("paleta ANSI do terminal", () => {
  const ansi = Array.from({ length: 16 }, (_, i) => `--ansi-${i}`);

  test("o fundo do terminal é #131210 e as 16 cores estão no :root", () => {
    expect(hexVar("--term-bg")).toBe("#131210");
    for (const n of ansi) expect(() => hexVar(n)).not.toThrow();
  });

  test("da 1 à 15, cada cor tem pelo menos 4,5:1 sobre --term-bg (a 0, preto, é fundo)", () => {
    const bg = hexVar("--term-bg");
    for (const n of ansi.slice(1)) {
      const r = contrast(hexVar(n), bg);
      expect(r, `${n} ${hexVar(n)} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("tons neutros: nenhuma cor passa de croma 0,08 (sem neon)", () => {
    for (const n of ansi) {
      const c = chroma(hexVar(n));
      expect(c, `${n} ${hexVar(n)} croma ${c.toFixed(3)}`).toBeLessThanOrEqual(0.08);
    }
  });

  test("texto do terminal e o cinza sobre ele passam 4,5:1", () => {
    const bg = hexVar("--term-bg");
    expect(contrast(hexVar("--term-fg"), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexVar("--on-term-dim"), bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("tokens de cor", () => {
  test("--dim tem 4,5:1 sobre as superfícies onde é texto", () => {
    for (const s of ["--frame", "--bar", "--side", "--surface", "--tab", "--field-bg", "--inset"]) {
      const r = contrast(hexVar("--dim"), hexVar(s));
      expect(r, `--dim sobre ${s} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("--muted (placeholder) tem 4,5:1 sobre o campo", () => {
    expect(contrast(hexVar("--muted"), hexVar("--field-bg"))).toBeGreaterThanOrEqual(4.5);
  });

  test("ícone cinza na aba ativa e na linha aberta: --muted tem 3:1 sobre --tab-on", () => {
    expect(contrast(hexVar("--muted"), hexVar("--tab-on"))).toBeGreaterThanOrEqual(3);
  });

  test("--control-border tem 3:1 sobre as superfícies de controles", () => {
    for (const s of ["--term-bg", "--inset", "--side", "--bar", "--surface"]) {
      const r = contrast(hexVar("--control-border"), hexVar(s));
      expect(r, `--control-border sobre ${s} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(3);
    }
  });

  test("--field-border tem 3:1 sobre os fundos em volta dos campos", () => {
    for (const s of ["--bar", "--side", "--surface", "--field-bg", "--frame"]) {
      const r = contrast(hexVar("--field-border"), hexVar(s));
      expect(r, `--field-border sobre ${s} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(3);
    }
  });

  // Espera e aviso (esperando você, interrompida, fora do ar) é um papel só, um token só: --warn. É texto
  // no erro da máquina (.msg.warn da linha fora do ar, sobre o menu) e ícone na aba ativa e na linha aberta (--tab-on).
  test("--warn tem 4,5:1 sobre as superfícies do menu e 3:1 sobre --tab-on", () => {
    for (const s of ["--frame", "--bar", "--side", "--surface", "--tab"]) {
      const r = contrast(hexVar("--warn"), hexVar(s));
      expect(r, `--warn sobre ${s} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hexVar("--warn"), hexVar("--tab-on"))).toBeGreaterThanOrEqual(3);
    expect(chroma(hexVar("--warn"))).toBeLessThanOrEqual(0.08);
  });

  test("--interrupted é distinto de --warn, mantém croma <= 0,08 e passa 4,5:1 nas superfícies", () => {
    expect(hexVar("--interrupted")).not.toBe(hexVar("--warn"));
    expect(chroma(hexVar("--interrupted"))).toBeLessThanOrEqual(0.08);
    for (const s of ["--frame", "--bar", "--side", "--surface", "--tab"]) {
      const r = contrast(hexVar("--interrupted"), hexVar(s));
      expect(r, `--interrupted sobre ${s} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hexVar("--interrupted"), hexVar("--tab-on"))).toBeGreaterThanOrEqual(3);
  });

  test("esperando você, erro da máquina e selo usam --warn; interrompida usa --interrupted", () => {
    for (const sel of [".state-waiting", ".msg.warn", ".wait-badge"]) {
      const rule = new RegExp(String.raw`${sel.replace(".", String.raw`\.`)}\s*\{[^}]*var\(--warn\)`);
      expect(rule.test(noComments), sel).toBe(true);
    }
    const intr = /\.state-interrupted\s*\{[^}]*var\(--interrupted\)/;
    expect(intr.test(noComments), ".state-interrupted").toBe(true);
  });

  // O número de "esperando você" (menu fechado e ☰) é texto escuro sobre a pílula âmbar.
  test("o número do selo âmbar: --on-accent sobre --warn passa 4,5:1", () => {
    const r = contrast(hexVar("--on-accent"), hexVar("--warn"));
    expect(r, `--on-accent sobre --warn = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    const rule = ruleBody(".wait-badge") ?? "";
    expect(rule).toMatch(/background\s*:\s*var\(--warn\)/);
    expect(rule).toMatch(/color\s*:\s*var\(--on-accent\)/);
  });

  test("texto sobre o acento passa 4,5:1", () => {
    expect(contrast(hexVar("--on-accent"), hexVar("--accent"))).toBeGreaterThanOrEqual(4.5);
  });

  test("o :root declara color-scheme e os tokens novos", () => {
    expect(VARS.has("--term")).toBe(false);
    for (const n of ["--term-fg", "--term-cursor", "--term-selection", "--field-bg", "--inset", "--surface", "--control-border", "--hairline", "--interrupted", "--focus", "--scrim", "--on-accent", "--on-term-dim"]) {
      expect(VARS.has(n), n).toBe(true);
    }
    expect(/:root\s*\{[^}]*color-scheme\s*:\s*dark/.test(noComments)).toBe(true);
  });
});

describe("movimento reduzido", () => {
  test("nada se mexe: a regra para a animação e não troca por pisca", () => {
    const block = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(noComments);
    expect(block, "falta o bloco de movimento reduzido").not.toBeNull();
    const body = block?.[1] ?? "";
    const anims = [...body.matchAll(/animation\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(anims.length).toBeGreaterThan(0);
    for (const a of anims) expect(a).toBe("none");
    expect(noComments).not.toMatch(/@keyframes\s+blink/);
  });
});

// Corpo do primeiro bloco com este seletor exato (sem @media), ou null.
function ruleBody(selector: string): string | null {
  const text = noComments.split(String.fromCharCode(13)).join(""); // o arquivo pode estar com CRLF
  const open = `${selector} {`;
  let from = 0;
  for (;;) {
    const at = text.indexOf(open, from);
    if (at < 0) return null;
    // Só vale se o seletor começa a regra (depois de "}" ou do começo do arquivo), não no meio de uma lista.
    const before = text.slice(0, at).trimEnd();
    if (before === "" || before.endsWith("}")) return text.slice(at + open.length, text.indexOf("}", at));
    from = at + open.length;
  }
}

describe("foco visível (WCAG 2.4.7)", () => {
  test("o foco do botão usa o token --focus", () => {
    const body = ruleBody("button:focus-visible,\ninput:focus-visible,\nselect:focus-visible,\ntextarea:focus-visible") ?? "";
    expect(body).toMatch(/outline\s*:\s*2px solid var\(--focus\)/);
  });

  test(".wall-preset.mine marca o layout próprio com a borda tracejada e deixa o outline só para o foco", () => {
    const body = ruleBody(".wall-preset.mine");
    expect(body, "falta a regra .wall-preset.mine").not.toBeNull();
    expect(body).not.toMatch(/outline/);
    expect(body).toMatch(/border-style\s*:\s*dashed/);
  });
});

// Corpo do bloco @media que começa com esta condição (a chave que fecha é a que volta ao nível 0).
function mediaBody(condition: string): string | null {
  const text = noComments.split(String.fromCharCode(13)).join("");
  const at = text.indexOf(`@media ${condition} {`);
  if (at < 0) return null;
  let depth = 0;
  for (let i = text.indexOf("{", at); i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(text.indexOf("{", at) + 1, i);
  }
  return null;
}

describe("teclado e leitor de tela", () => {
  // O ⋯ ficava escondido do celular (só aparecia na tarefa aberta) e o toque longo era o único caminho. Agora
  // fica à vista em toda linha, numa coluna própria; o toque longo continua como atalho.
  test("o ⋯ das linhas fica à vista no toque: nenhuma regra o esconde do celular", () => {
    expect(mediaBody("(pointer: coarse) and (width < 600px)")).toBeNull();
    expect(noComments).not.toMatch(/\.row-more[^{]*\{[^}]*(clip-path|display\s*:\s*none|visibility\s*:\s*hidden)/);
    expect(prop(ruleBody(".ses-row > .row-more"), "grid-column")).toBe("2");
  });

  test("o link Ir para o conteúdo fica fora da tela e entra com o foco", () => {
    const rest = ruleBody(".skip-link");
    expect(rest, "falta .skip-link").not.toBeNull();
    expect(rest).toMatch(/transform\s*:\s*translateY\(-200%\)/);
    const focus = ruleBody(".skip-link:focus");
    expect(focus, "falta .skip-link:focus").not.toBeNull();
    expect(focus).toMatch(/transform\s*:\s*none/);
    expect(focus).toMatch(/outline\s*:\s*2px solid var\(--focus\)/);
  });

  test("o botão ocupado (aria-disabled) esmaece como o desabilitado, sem perder o foco", () => {
    expect(noComments).toMatch(/\.btn\[aria-disabled="true"\]/);
  });
});

// Todos os blocos @media com esta condição (o arquivo tem mais de um com a mesma).
function mediaBodies(condition: string): string[] {
  const text = noComments.split(String.fromCharCode(13)).join("");
  const open = `@media ${condition} {`;
  const out: string[] = [];
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at + open.length)) {
    const start = text.indexOf("{", at);
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) {
        out.push(text.slice(start + 1, i));
        break;
      }
    }
  }
  return out;
}

// Valor de uma propriedade num corpo de regra; var(--x) vira o valor do :root.
function prop(body: string | null, name: string): string {
  const m = new RegExp(String.raw`(?:^|[;\s])${name}\s*:\s*([^;]+);`).exec(body ?? "");
  if (!m) throw new Error(`falta ${name}`);
  return resolveVars(m[1].trim());
}

// var(--x) vira o valor do :root, também quando o valor é outro var() (--pad-strip -> --space-3 -> 6px).
function resolveVars(v: string): string {
  let out = v;
  for (let i = 0; i < 5 && out.includes("var("); i++) out = out.replace(/var\((--[\w-]+)\)/g, (_, name: string) => VARS.get(name) ?? "");
  return out;
}

// Tamanho de letra em px de um valor já resolvido ("0.75rem" -> 12, "14px" -> 14), com a raiz em 16 px.
function fontPx(v: string): number {
  const n = Number.parseFloat(v);
  return v.endsWith("rem") ? n * 16 : n;
}

// Medidas em px de um valor ("2px 4px 2px 6px", "1px solid #333"): só os números com px.
const pxs = (v: string): number[] => [...v.matchAll(/(-?[\d.]+)px/g)].map((m) => Number(m[1]));

// wall.ts e wall-fit.ts calculam a grade com cópias destas medidas do CSS. Mudou o CSS, muda a cópia:
// foi assim que o gap (2 contra 3) e o cabeçalho do quadro (28 contra 34) ficaram para trás.
describe("medidas do Mural que o TS copia do CSS", () => {
  test("WALL_GRID_GAP é o gap de .wall-grid", () => {
    expect(WALL_GRID_GAP).toBe(pxs(prop(ruleBody(".wall-grid"), "gap"))[0]);
  });

  test("TILE_CHROME_W e TILE_CHROME_H: bordas de .tile e o cabeçalho (padding de .tile-head + botões ✕, ⤢ e ⋯)", () => {
    const border = pxs(prop(ruleBody(".tile"), "border"))[0];
    const [padTop, , padBottom] = pxs(prop(ruleBody(".tile-head"), "padding"));
    const button = pxs(prop(ruleBody(".tile-x,\n.tile-zoom,\n.tile-more"), "min-height"))[0];
    expect(TILE_CHROME_W).toBe(2 * border);
    expect(TILE_CHROME_H).toBe(2 * border + padTop + padBottom + button);
  });

  test("WALL_BAR_H: o botão mais alto da barra, o padding de cima e de baixo e a borda", () => {
    // O .btn da barra ("＋ Personalizado") não tem padding vertical: com ele, o texto de 19 px passava
    // da altura mínima e a barra media 46, não 45.
    expect(prop(ruleBody(".wall-bar > .btn"), "padding-block")).toBe("0");
    const bar = ruleBody(".wall-bar");
    const [padTop, , padBottom = padTop] = pxs(prop(bar, "padding"));
    const border = pxs(prop(bar, "border-bottom"))[0];
    const tallest = Math.max(pxs(prop(ruleBody(".wall-preset"), "min-height"))[0], pxs(prop(ruleBody(".btn"), "min-height"))[0]);
    expect(WALL_BAR_H).toBe(tallest + padTop + padBottom + border);
  });
});

// A barra de teclas aparece ou some só pelo CSS: com mouse e teclado completo (hover e ponteiro fino)
// ela some, a menos que ⚙ › Tela diga "Sempre"; "Nunca" a esconde em qualquer aparelho.
describe("barra de teclas automática (regra só no CSS)", () => {
  test("ponteiro fino esconde, fora de Sempre", () => {
    const bodies = mediaBodies("(hover: hover) and (pointer: fine)");
    const rule = bodies.map((b) => /\.app:not\(\[data-keys="always"\]\)\s+\.keys\s*\{([^}]*)\}/.exec(b)).find((m) => m !== null);
    expect(rule, "falta .app:not([data-keys=always]) .keys no bloco de ponteiro fino").toBeTruthy();
    expect(rule?.[1]).toMatch(/display\s*:\s*none/);
  });

  test("Nunca esconde em qualquer aparelho", () => {
    expect(ruleBody('.app[data-keys="never"] .keys')).toMatch(/display\s*:\s*none/);
  });
});

// Alvos de toque (achado C-P2-6). O CSS de base serve ao mouse; o bloco (pointer: coarse) sobe tudo a 44 px.
describe("toque: alvos de 44 px", () => {
  const coarse = mediaBodies("(pointer: coarse)").join("\n");

  // Valor de uma propriedade na última regra do bloco de toque cujo seletor (lista com vírgulas) o inclui.
  function touch(selector: string, name: string): string | null {
    let found: string | null = null;
    for (const m of coarse.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!m[1].split(",").some((x) => x.trim() === selector)) continue;
      const v = new RegExp(String.raw`(?:^|[;\s])${name}\s*:\s*([^;]+);`).exec(m[2]);
      if (v) found = v[1].trim();
    }
    return found;
  }

  test("botões de ícone, do cabeçalho do menu e das linhas: 44 por 44", () => {
    for (const [sel, a, b] of [
      [".icon-btn", "min-width", "min-height"],
      [".head-btn", "width", "height"],
      [".row-btn", "width", "height"],
      [".key", "min-width", "height"],
    ] as const) {
      expect(touch(sel, a), `${sel} ${a}`).toBe("44px");
      expect(touch(sel, b), `${sel} ${b}`).toBe("44px");
    }
  });

  test("linhas e miolos clicáveis do menu, abas, barras e botões: a altura é de 44 px", () => {
    for (const sel of [".ws-head", ".proj-main", ".tree-name", ".ses-main", ".more-btn", ".base-link", ".arch-toggle", ".mode-item", ".tab", ".tab-main", ".tab-menu", ".tab-close", ".key", ".wall-preset", ".btn"]) {
      expect(touch(sel, "min-height"), sel).toBe("44px");
    }
    for (const sel of [".tab-menu", ".tab-close", ".key", ".tile-x"]) expect(touch(sel, "min-width"), sel).toBe("44px");
  });

  // Sem zona morta dentro de linha que parece toda clicável: o miolo ocupa a altura da linha.
  test("o miolo clicável da linha e da aba ocupa a altura toda (align-self: stretch)", () => {
    for (const sel of [".proj-main,\n.tree-name", ".ses-main", ".tab-main"]) {
      expect(prop(ruleBody(sel), "align-self"), sel).toBe("stretch");
    }
  });

  // O cabeçalho do quadro do Mural sobe a 44 px no toque, e o quadro mínimo da grade (wall-fit.tileMinBox, com
  // coarse) conta com isso: 2 + 2 + 44 + 2 = TILE_CHROME_H_COARSE. Com mouse segue em 28 (TILE_CHROME_H, acima).
  test("o botão do cabeçalho do quadro tem 44 px de lado no toque, e TILE_CHROME_H_COARSE é o cabeçalho com ele", () => {
    for (const sel of [".tile-x", ".tile-zoom", ".tile-more"]) {
      expect(touch(sel, "min-width"), `${sel} min-width`).toBe("44px");
      expect(touch(sel, "min-height"), `${sel} min-height`).toBe("44px");
    }
    const border = pxs(prop(ruleBody(".tile"), "border"))[0];
    const [padTop, , padBottom] = pxs(prop(ruleBody(".tile-head"), "padding"));
    const button = Number.parseFloat(touch(".tile-x", "min-height") ?? "");
    expect(TILE_CHROME_H_COARSE).toBe(2 * border + padTop + padBottom + button);
  });

  // A barra do Mural no toque: o botão mais alto sobe a 44 px (.wall-preset e .btn), e o chute da altura antes de
  // a barra estar na tela (wall.barH) conta com isso: 44 + 6 + 6 + 1 = WALL_BAR_H_COARSE.
  test("WALL_BAR_H_COARSE é a barra com os botões de 44 px: o mais alto, o padding de cima e de baixo e a borda", () => {
    const tallest = Math.max(Number.parseFloat(touch(".wall-preset", "min-height") ?? ""), Number.parseFloat(touch(".btn", "min-height") ?? ""));
    expect(tallest).toBe(44);
    const bar = ruleBody(".wall-bar");
    const [padTop, , padBottom = padTop] = pxs(prop(bar, "padding"));
    const border = pxs(prop(bar, "border-bottom"))[0];
    // O bloco de toque não redefine o padding nem a borda da barra: valem os de base.
    expect(touch(".wall-bar", "padding")).toBeNull();
    expect(touch(".wall-bar", "border-bottom")).toBeNull();
    expect(WALL_BAR_H_COARSE).toBe(tallest + padTop + padBottom + border);
  });

  // §7: o chip "<agente> rodando ▸" tem a altura do botão de lançador nos dois modos. A barra não muda de altura
  // quando o agente começa ou para, e o terminal embaixo dela não se redimensiona (nem manda resize ao agente).
  test("o chip do agente tem a altura da tecla: 32 px com mouse e 44 px no toque", () => {
    expect(prop(ruleBody(".harness-chip"), "height")).toBe(prop(ruleBody(".key"), "height"));
    expect(touch(".harness-chip", "height")).toBe(touch(".key", "height"));
    expect(touch(".harness-chip", "min-height")).toBe("44px");
  });

  test("com mouse o botão do cabeçalho segue em 28 px (a altura que TILE_CHROME_H conta)", () => {
    expect(prop(ruleBody(".tile-x,\n.tile-zoom,\n.tile-more"), "min-height")).toBe("28px");
  });
});

// A barra de teclas: 8 teclas de 44 px dão 352 px, e a primeira tela do Fold fechado tem 360. Esc, Tab, Ctrl, as
// quatro setas e Enter (os dois primeiros grupos) cabem sem rolar; a divisória não ocupa largura.
describe("barra de teclas no toque", () => {
  test("os dois primeiros grupos, a 44 px cada tecla, cabem em 360 px", () => {
    const first = KEY_GROUPS[0].length + KEY_GROUPS[1].length;
    expect(first).toBe(8);
    expect(first * 44).toBeLessThanOrEqual(360);
  });

  test("no toque as teclas se encostam (gap 0, sem padding lateral) e a divisória não tem largura", () => {
    const body = mediaBodies("(pointer: coarse)").find((b) => /\.keys\s*\{/.test(b)) ?? "";
    expect(body).toMatch(/\.keys\s*\{[^}]*gap\s*:\s*0[;\s]/);
    expect(body).toMatch(/padding-inline\s*:\s*0[;\s]/);
    expect(prop(ruleBody(".key-sep"), "flex")).toBe("0 0 0");
  });

  test("o desenho da tecla é o ::before, 2 px para dentro do alvo", () => {
    const body = mediaBodies("(pointer: coarse)").find((b) => /\.key::before/.test(b)) ?? "";
    expect(body).toMatch(/\.key::before\s*\{[^}]*inset\s*:\s*2px/);
  });

  // Com as teclas todas à vista o degradê não pode esfumar a última (Enter): só vale onde keybar.ts põe a classe.
  test("o degradê da borda só existe com .fade-l e .fade-r, nunca na barra de base", () => {
    expect(prop(ruleBody(".keys"), "overflow-x")).toBe("auto");
    expect(ruleBody(".keys")).not.toMatch(/mask-image/);
    expect(ruleBody(".keys.fade-r")).toMatch(/mask-image/);
    expect(ruleBody(".keys.fade-l")).toMatch(/mask-image/);
    expect(ruleBody(".keys.fade-l.fade-r")).toMatch(/mask-image/);
  });
});

// Menus ⋯, perguntas e listas de escolha: popover no PC, folha de baixo no celular. O <dialog> é o mesmo.
describe("formas do menu (popover e folha)", () => {
  test("o popover é fixo, sem margem automática, e não escurece a página", () => {
    const pop = ruleBody(".app-dialog.pop") ?? "";
    expect(pop).toMatch(/position\s*:\s*fixed/);
    expect(pop).toMatch(/margin\s*:\s*0/);
    expect(ruleBody(".app-dialog.pop::backdrop")).toMatch(/background\s*:\s*transparent/);
  });

  test("a folha cola embaixo, ocupa a largura e tem as pontas de cima redondas", () => {
    const sheet = ruleBody(".app-dialog.sheet") ?? "";
    expect(sheet).toMatch(/inset\s*:\s*auto 0 0 0/);
    expect(sheet).toMatch(/width\s*:\s*100%/);
    expect(sheet).toMatch(/border-radius\s*:\s*14px 14px 0 0/);
  });
});

describe("index.html", () => {
  test("o nome é Tilde", () => {
    expect(html).toMatch(/<title>Tilde<\/title>/);
    expect(html).not.toMatch(/Pier/);
  });

  // Sem seletor de tema (parte 4): a página é escura. O :root também declara dark.
  test("color-scheme é só dark", () => {
    expect(html).toMatch(/<meta name="color-scheme" content="dark"\s*\/>/);
  });
});

// Faixa "Reconectando…" (link-banner.ts): calma, legível e sem movimento.
describe("faixa Reconectando…", () => {
  test("texto âmbar e texto comum passam 4,5:1 sobre a superfície da faixa (--tab)", () => {
    const box = ruleBody(".link-banner-box") ?? "";
    expect(box).toMatch(/background\s*:\s*var\(--tab\)/);
    expect(box).toMatch(/color\s*:\s*var\(--text\)/);
    expect(ruleBody(".link-banner-lead") ?? "").toMatch(/color\s*:\s*var\(--warn\)/);
    expect(contrast(hexVar("--warn"), hexVar("--tab"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hexVar("--text"), hexVar("--tab"))).toBeGreaterThanOrEqual(4.5);
  });

  test("piso de 12 px, quebra de linha em quadro estreito, sem movimento e sem bloquear o toque", () => {
    const box = ruleBody(".link-banner-box") ?? "";
    expect(fontPx(prop(box, "font-size")), "o piso é 12 px").toBeGreaterThanOrEqual(12);
    expect(box).toMatch(/flex-wrap\s*:\s*wrap/);
    for (const sel of [".link-banner", ".link-banner-box", ".link-banner-lead", ".link-banner-count"]) {
      expect(ruleBody(sel) ?? "", sel).not.toMatch(/animation|transition|transform/);
    }
    expect(ruleBody(".link-banner") ?? "").toMatch(/pointer-events\s*:\s*none/);
  });

  test("a faixa fica acima das camadas do xterm (11) e abaixo do menu e do fundo escurecido, que ficam fora do contexto", () => {
    const z = /z-index\s*:\s*(\d+)/.exec(ruleBody(".link-banner") ?? "");
    expect(Number(z?.[1])).toBeGreaterThan(11);
    // O contexto que isola o z-index da faixa: a tela do terminal principal e o quadro do Mural.
    expect(ruleBody(".term-screen") ?? "").toMatch(/isolation\s*:\s*isolate/);
    expect(ruleBody(".tile-term") ?? "").toMatch(/isolation\s*:\s*isolate/);
  });

  test("barra de teclas fora do ar escurece as teclas", () => {
    expect(ruleBody('.keys[aria-disabled="true"] .key') ?? "").toMatch(/opacity\s*:\s*0?\.\d+/);
  });
});

// Achado 8 de 08/11: com o mouse em cima, o ⋯ e a alça cobrem o fim da linha de tarefa (o tempo some por baixo
// deles). Medido na Task 13 a 1920 px: o ⋯ cobria 5,2 px de um título de duas linhas com o tempo "3h". A coluna do
// tempo reserva pelo menos a largura deles, e o título nunca fica por baixo.
describe("linha de tarefa: o ⋯ não cobre o título", () => {
  const fine = mediaBodies("(hover: hover) and (pointer: fine)").join("\n");
  const fineRule = (sel: string): string => new RegExp(String.raw`(?:^|\})\s*${sel.replace(/[.:]/g, "\\$&")}\s*\{([^}]*)\}`).exec(fine)?.[1] ?? "";

  test("com mouse, a coluna do tempo cobre o ⋯ e a alça, com 4 px de folga até o título", () => {
    const minW = pxs(prop(fineRule(".ses-time"), "min-width"))[0];
    const tools = pxs(prop(ruleBody(".row-btn"), "width"))[0] + pxs(prop(ruleBody(".grip"), "width"))[0];
    const padRight = pxs(prop(ruleBody(".ses-main"), "padding"))[1];
    const gap = pxs(prop(ruleBody(".ses-main"), "gap"))[0];
    const margin = pxs(prop(ruleBody(".ses-time"), "margin-left"))[0];
    // Da borda direita do conteúdo da linha: o ⋯ começa a 28 + 18 px; o título acaba antes do respiro de .ses-main,
    // do tempo e do vão entre os dois.
    expect(padRight + minW + margin + gap - tools).toBeGreaterThanOrEqual(4);
  });

  test("a linha sem tempo também guarda a coluna com mouse; no toque (⋯ ao lado, não por cima) o vazio some", () => {
    expect(prop(ruleBody(".ses-time:empty"), "display")).toBe("none");
    expect(prop(fineRule(".ses-time:empty"), "display")).not.toBe("none");
  });
});

// Spec §4.2: a dica de Ctrl+Shift+M no estado vazio é de teclado; no toque ela não diz nada útil e some.
describe("estado vazio: a dica do atalho de saída", () => {
  test("escondida por padrão e à vista só com mouse e teclado (hover e ponteiro fino)", () => {
    expect(prop(ruleBody(".empty-hint"), "display")).toBe("none");
    const fine = mediaBodies("(hover: hover) and (pointer: fine)").join("\n");
    expect(fine).toMatch(/(?:^|\})\s*\.empty-hint\s*\{[^}]*display\s*:\s*block/);
  });
});

// Achado C-P3-5: o xterm.css pinta o .xterm-viewport de #000, e o respiro do .xterm (4 px em cima, 6 à esquerda)
// deixava uma faixa preta à vista. O xterm.css entra no pacote depois deste arquivo: com duas classes o empate é
// dele, então a regra precisa de três.
describe("terminal sem faixa preta", () => {
  test("o fundo do .xterm-viewport é o --term-bg no terminal principal e nos quadros, com mais peso que o xterm.css", () => {
    const body = ruleBody(".term-screen .xterm .xterm-viewport,\n.tile-term .xterm .xterm-viewport") ?? "";
    expect(body).toMatch(/background-color\s*:\s*var\(--term-bg\)/);
  });
});

// Escalas (spec §6.2, achados C-P2-12 e C-P3-9): espaço, raio e letra têm poucos degraus, em tokens do :root, e o
// CSS escolhe um em vez de inventar. Estes testes leem o styles.css: um valor solto de volta falha aqui.
describe("escalas de espaço, raio, letra e alvo", () => {
  const num = (name: string): number => Number.parseFloat(VARS.get(name) ?? "NaN");

  test("espaço: --space-1..6 são 2, 4, 6, 8, 12 e 16 px", () => {
    expect([1, 2, 3, 4, 5, 6].map((i) => VARS.get(`--space-${i}`))).toEqual(["2px", "4px", "6px", "8px", "12px", "16px"]);
  });

  test("raio: --radius-1 e --radius-2 são 4 e 8 px", () => {
    expect([VARS.get("--radius-1"), VARS.get("--radius-2")]).toEqual(["4px", "8px"]);
  });

  test("letra em rem: --text-xs, --text-sm e --text-md são 12, 14 e 16 px com a raiz em 16", () => {
    expect([VARS.get("--text-xs"), VARS.get("--text-sm"), VARS.get("--text-md")]).toEqual(["0.75rem", "0.875rem", "1rem"]);
    expect([num("--text-xs"), num("--text-sm"), num("--text-md")].map((r) => r * 16)).toEqual([12, 14, 16]);
  });

  test("a raiz segue o navegador (100%) e o texto da tela é --text-sm", () => {
    expect(prop(ruleBody("html"), "font-size")).toBe("100%");
    expect(prop(ruleBody("body"), "font-size")).toBe("0.875rem");
  });

  test("toda letra vem de um token --text-*, e nenhuma é menor que 12 px (nem tem px solto)", () => {
    const sizes = [...noComments.matchAll(/font-size\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(sizes.length).toBeGreaterThan(20);
    for (const v of sizes) {
      expect(v, `font-size: ${v}`).toMatch(/^(100%|var\(--text-(xs|sm|md)\))$/);
      if (v !== "100%") expect(fontPx(resolveVars(v)), v).toBeGreaterThanOrEqual(12);
    }
    // O atalho font: também (a letra da tecla): token ou inherit.
    for (const m of noComments.matchAll(/(?:^|[;\s{])font\s*:\s*([^;]+);/g)) {
      expect(m[1].trim(), `font: ${m[1]}`).toMatch(/^(inherit|var\(--text-(xs|sm|md)\) .+)$/);
    }
  });

  test("--hit: 36 px com o mouse e 44 px no toque", () => {
    expect(VARS.get("--hit")).toBe("36px");
    expect(mediaBodies("(pointer: coarse)").join("\n")).toMatch(/:root\s*\{[^}]*--hit\s*:\s*44px/);
  });

  test("o tamanho mínimo de 36 px é o --hit, não um número solto", () => {
    expect(noComments).not.toMatch(/min-(width|height)\s*:\s*36px/);
    expect(prop(ruleBody(".icon-btn"), "min-height")).toBe("36px");
    expect(noComments).toMatch(/\.icon-btn\s*\{[^}]*min-height\s*:\s*var\(--hit\)/);
  });

  test("espaço (gap, padding, margin): os valores da escala entram por token, não por px solto", () => {
    const loose: string[] = [];
    for (const m of noComments.matchAll(/^\s*((?:gap|row-gap|column-gap|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?))\s*:\s*([^;]+);/gm)) {
      if (/(?<![\d.\-\w])(2|4|6|8|12|16)px(?![\w.])/.test(m[2])) loose.push(`${m[1]}: ${m[2]}`);
    }
    expect(loose).toEqual([]);
  });

  // Revisão da Tarefa 12: duas mudanças de medida que a troca por tokens não declarou voltam ao que eram.
  test("o aviso embaixo do terminal mantém 8 px em cima e embaixo (mais alto que a faixa de barra, de 6)", () => {
    expect(prop(ruleBody(".msg.strip.term-msg"), "padding-block")).toBe("8px");
    expect(ruleBody(".msg.strip.term-msg")).toMatch(/padding-block\s*:\s*var\(--space-4\)/);
  });

  test("o formulário de máquina dentro de ⚙ tem o raio dos controles (o de 6 px virou 4, não 8)", () => {
    expect(prop(ruleBody(".alias-form,\n.cfg-form"), "border-radius")).toBe("4px");
    expect(ruleBody(".alias-form,\n.cfg-form")).toMatch(/border-radius\s*:\s*var\(--radius-1\)/);
  });

  test("raio: só os tokens, mais o filete de 1 px, a pílula, o redondo e a ponta da folha", () => {
    const radii = [...noComments.matchAll(/border-radius\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(radii.length).toBeGreaterThan(20);
    const ok = /^(var\(--radius-[12]\)|1px|50%|9px|999px|14px 14px 0 0)$/;
    for (const r of radii) expect(r, `border-radius: ${r}`).toMatch(ok);
  });
});

// .key e .harness-btn eram duas classes com as mesmas declarações: agora é uma, a .key.
describe(".key é o botão da barra de teclas e o do harness", () => {
  test("nenhum seletor .harness-btn: o harness usa .key, e só a letra muda dentro da barra dele", () => {
    expect(noComments).not.toContain("harness-btn");
    expect(ruleBody(".harness-bar .key")).toMatch(/font-family\s*:\s*var\(--font-ui\)/);
    expect(ruleBody(".key")).toMatch(/font\s*:\s*var\(--text-sm\) var\(--font-mono\)/);
  });

  test("o desenho da tecla (::before, teclas coladas) é só da barra de teclas; o botão do harness segue com borda própria", () => {
    const coarse = mediaBodies("(pointer: coarse)").join("\n");
    expect(coarse).toMatch(/\.keys \.key::before/);
    expect(coarse).not.toMatch(/^\s*\.key::before/m);
    expect(coarse).toMatch(/\.keys \.key\s*\{[^}]*background\s*:\s*none/);
  });

  test("os dois têm 44 px de alvo no toque: a regra de .key sozinha", () => {
    const coarse = mediaBodies("(pointer: coarse)").join("\n");
    expect(coarse).toMatch(/(^|\n)\s*\.key\s*\{[^}]*min-height\s*:\s*44px/);
  });
});

// As mensagens de estado são uma classe, .msg, com variantes (eram nove classes com o mesmo visual).
describe("mensagens: .msg com variantes", () => {
  test(".msg é cinza e pequena; as variantes dizem a cor", () => {
    const base = ruleBody(".msg") ?? "";
    expect(base).toMatch(/font-size\s*:\s*var\(--text-xs\)/);
    expect(base).toMatch(/color\s*:\s*var\(--muted\)/);
    for (const [v, token] of [["danger", "--danger-text"], ["warn", "--warn"], ["ok", "--ok"], ["info", "--text-strong"]]) {
      expect(ruleBody(`.msg.${v}`) ?? "", `.msg.${v}`).toMatch(new RegExp(String.raw`color\s*:\s*var\(${token}\)`));
    }
  });

  test("as classes antigas não existem mais no CSS", () => {
    for (const old of [".field-error", ".modal-error", ".test-msg", ".warn-box", ".harness-err", ".ws-error"]) {
      expect(noComments, old).not.toMatch(new RegExp(String.raw`${old.replace(".", String.raw`\.`)}(?![\w-])`));
    }
  });

  test("nenhum módulo do TS usa as classes antigas (nem .harness-btn)", () => {
    const here = new URL("./", import.meta.url);
    const files = fs.readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(30);
    for (const f of files) {
      const src = fs.readFileSync(new URL(f, here), "utf8");
      expect(src, f).not.toMatch(/(field-error|modal-error|test-msg|warn-box|harness-err|harness-btn|ws-error)/);
    }
  });

  test("a cor de cada mensagem passa 4,5:1 sobre a superfície onde ela fica", () => {
    for (const [token, surface] of [["--danger-text", "--tab"], ["--danger-text", "--bar"], ["--danger-text", "--inset"], ["--ok", "--bar"], ["--muted", "--bar"], ["--text-strong", "--bar"]]) {
      const r = contrast(hexVar(token), hexVar(surface));
      expect(r, `${token} sobre ${surface} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("agrupamento por máquina (remote) no menu lateral", () => {
  test("cabeçalho da máquina usa --text-strong, --font-mono e --text-sm, alinhado à esquerda, com divisor e fio guia", () => {
    const name = ruleBody(".machine-name") ?? "";
    expect(name).toMatch(/color\s*:\s*var\(--text-strong\)/);
    expect(name).toMatch(/font-family\s*:\s*var\(--font-mono\)/);
    expect(name).toMatch(/font-size\s*:\s*var\(--text-sm\)/);
    const main = ruleBody(".proj-main,\n.tree-name") ?? "";
    expect(main).toMatch(/justify-content\s*:\s*flex-start/);
    expect(main).toMatch(/text-align\s*:\s*left/);
    expect(ruleBody(".tree-machine + .tree-machine") ?? "").toMatch(/border-top\s*:\s*1px solid var\(--border\)/);
    expect(ruleBody(".tree-body::before") ?? "").toMatch(/background\s*:\s*var\(--border\)/);
    expect(ruleBody(".tree-folders,\n.tree-loose") ?? "").toMatch(/--ind\s*:\s*20px/);
  });

  test("contador de projetos e rótulo da ~ passam 4,5:1 sobre --side e --tab", () => {
    for (const surface of ["--side", "--tab"]) {
      const r = contrast(hexVar("--dim"), hexVar(surface));
      expect(r, `--dim sobre ${surface} = ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("separação semântica e correções da crítica de design", () => {
  test("--accent é distinto de --warn, compartilha --focus e mantém croma editorial <= 0,08 (sem neon)", () => {
    expect(hexVar("--accent")).not.toBe(hexVar("--warn"));
    expect(hexVar("--focus")).toBe(hexVar("--accent"));
    expect(chroma(hexVar("--accent"))).toBeLessThanOrEqual(0.08);
    expect(contrast(hexVar("--accent"), hexVar("--bar"))).toBeGreaterThanOrEqual(4.5);
  });

  test("botões primários usam preenchimento sólido em --accent com --on-accent", () => {
    const primary = ruleBody(".btn.primary") ?? "";
    expect(primary).toMatch(/background\s*:\s*var\(--accent\)/);
    expect(primary).toMatch(/color\s*:\s*var\(--on-accent\)/);
    const modalPrimary = ruleBody(".modal button.primary") ?? "";
    expect(modalPrimary).toMatch(/background\s*:\s*var\(--accent\)/);
    expect(modalPrimary).toMatch(/color\s*:\s*var\(--on-accent\)/);
  });

  test("span.xterm-dim supera a opacidade 0.5 do xterm.css para manter >= 4,5:1 no SGR 2", () => {
    expect(noComments).toMatch(/\.term-screen \.xterm \.xterm-rows span\.xterm-dim/);
    expect(noComments).toMatch(/color\s*:\s*var\(--on-term-dim\)/);
  });

  test(".btn.small no toque respeita largura mínima de 44 px e #ws-add-btn não duplica no desktop", () => {
    const coarse = mediaBodies("(pointer: coarse)").join("\n");
    expect(coarse).toMatch(/\.btn\.small\s*\{[^}]*min-width\s*:\s*44px/);
    expect(noComments).not.toMatch(/#ws-add-btn/);
  });

  test(".tree-machine-head reserva coluna própria ao botão de reconectar e o mantém visível quando há falha", () => {
    expect(prop(ruleBody(".tree-machine-head"), "grid-template-columns")).toBe("minmax(0, 1fr) auto auto auto auto");
    expect(prop(ruleBody(".tree-machine-head > .row-reconnect"), "grid-column")).toBe("2");
    expect(prop(ruleBody(".tree-machine-head > .row-add"), "grid-column")).toBe("3");
    expect(prop(ruleBody(".tree-machine-head > .row-more"), "grid-column")).toBe("4");
    expect(prop(ruleBody(".tree-machine-head > .grip"), "grid-column")).toBe("5");
    expect(ruleBody(".tree-machine-head.has-issue > .row-reconnect") ?? "").toMatch(/color\s*:\s*var\(--warn\)/);
  });
});

// Medido em 05/12 no celular (412 px): o aviso "Copiado." fica 1,5 s por cima da barra de teclas, e o toque
// dado na tecla Copiar ou Colar nesse tempo parava no aviso. Só o botão do aviso (Desfazer) recebe o toque.
describe("aviso no pé da tela não segura o toque", () => {
  test("o toque atravessa o aviso e chega à tecla que está por baixo; o botão do aviso continua tocável", () => {
    expect(prop(ruleBody(".toast-stack"), "pointer-events")).toBe("none");
    expect(prop(ruleBody(".toast"), "pointer-events")).toBe("none");
    expect(prop(ruleBody(".toast-action"), "pointer-events")).toBe("auto");
  });
});

describe("aviso de um link no painel Copiar", () => {
  test("fica na fileira de baixo, na largura toda da linha do link", () => {
    expect(prop(ruleBody(".copy-link-note"), "flex")).toBe("1 1 100%");
    expect(prop(ruleBody(".cfg-item"), "flex-wrap")).toBe("wrap");
  });
});
