import { describe, expect, test } from "vitest";
import { ACTIONS, applyMods, ATTACH, COPY, GHOST_CLICK_MS, isGhostClick, isNonKeystroke, isTap, KEY_GROUPS, keybarOrder, keyBytes, KEYS, loadKeybarMode, PASTE, saveKeybarMode, scrollFades, SEP } from "./keybar";
import keybarSource from "./keybar.ts?raw";

describe("keybar", () => {
  test("keyBytes", () => {
    expect(keyBytes("Esc", false)).toBe("\x1b");
    expect(keyBytes("Tab", false)).toBe("\t");
    expect(keyBytes("↑", false)).toBe("\x1b[A");
    expect(keyBytes("↑", true)).toBe("\x1bOA");
    expect(keyBytes("Home", false)).toBe("\x1b[H");
    expect(keyBytes("End", false)).toBe("\x1b[F");
    expect(keyBytes("PgUp", false)).toBe("\x1b[5~");
    expect(keyBytes("PgDn", false)).toBe("\x1b[6~");
  });

  test("keyBytes: Enter manda CR (o que o terminal espera de Enter)", () => {
    expect(keyBytes("Enter", false)).toBe("\r");
    expect(keyBytes("Enter", true)).toBe("\r");
  });

  test("keyBytes: caracteres simples passam como estão", () => {
    expect(keyBytes("/", false)).toBe("/");
    expect(keyBytes("|", true)).toBe("|");
  });

  test("applyMods ctrl+c then disarms", () => {
    expect(applyMods("c", { ctrl: true, alt: false })).toEqual({ out: "\x03", mods: { ctrl: false, alt: false } });
  });

  test("applyMods alt prefixes ESC", () => {
    expect(applyMods("x", { ctrl: false, alt: true }).out).toBe("\x1bx");
  });

  test("applyMods ctrl+[ is ESC", () => {
    expect(applyMods("[", { ctrl: true, alt: false }).out).toBe("\x1b");
  });

  test("applyMods sem modificador devolve o dado intacto", () => {
    expect(applyMods("ab", { ctrl: false, alt: false })).toEqual({ out: "ab", mods: { ctrl: false, alt: false } });
  });

  test("applyMods ctrl+? é DEL e ctrl+espaço é NUL", () => {
    expect(applyMods("?", { ctrl: true, alt: false }).out).toBe("\x7f");
    expect(applyMods(" ", { ctrl: true, alt: false }).out).toBe("\x00");
  });

  test("applyMods ctrl sobre caractere sem controle correspondente mantém o dado", () => {
    expect(applyMods("1", { ctrl: true, alt: false }).out).toBe("1");
  });

  test("isNonKeystroke: resposta com ESC e mais de um caractere passa direto", () => {
    expect(isNonKeystroke("[<64;10;5M")).toBe(true);
    expect(isNonKeystroke("[200~colado[201~")).toBe(true);
    expect(isNonKeystroke("")).toBe(false);
    expect(isNonKeystroke("c")).toBe(false);
    expect(isNonKeystroke("abc")).toBe(false);
  });

  test("isTap: toque curto sim, arrasto ou cancelamento não", () => {
    expect(isTap(0, 0, false)).toBe(true);
    expect(isTap(3, 4, false)).toBe(true); // 5 px, dentro dos 8 px
    expect(isTap(6, 6, false)).toBe(false); // 8,49 px
    expect(isTap(0, 0, true)).toBe(false);
    expect(isTap(7.9, 0, false)).toBe(true);
    expect(isTap(8, 0, false)).toBe(false);
  });

  // Clique de teclado (Enter, Espaço), de leitor de tela (TalkBack) e de .click() sintético tem detail 0.
  // O de mouse e o de toque têm detail >= 1, e esses já foram tratados no pointerup: não podem repetir a tecla.
  // A tecla age no fim do toque (pointerup). O click que o navegador manda depois é do mesmo gesto e tem a
  // mesma hora: medido em 21/11 na WebView do Android (0 ms de diferença) e no Chromium 145 (1 ms). O detail desse
  // click não serve de critério: na WebView ele veio 0, veio 1 e houve toque sem click nenhum.
  test("isGhostClick: o click do mesmo gesto do toque que já agiu", () => {
    expect(isGhostClick(7915, 7915)).toBe(true);
    expect(isGhostClick(6209, 6208)).toBe(true);
  });

  test("isGhostClick: um toque novo, mesmo logo em seguida, não é fantasma", () => {
    expect(isGhostClick(8215, 7915)).toBe(false); // 300 ms depois: a pessoa tocou de novo
    expect(isGhostClick(7915 + GHOST_CLICK_MS, 7915)).toBe(false);
  });

  test("isGhostClick: sem toque antes (teclado, leitor de tela) ou com hora anterior ao toque, não é", () => {
    expect(isGhostClick(7915, null)).toBe(false);
    expect(isGhostClick(7000, 7915)).toBe(false);
  });
});

// A barra rola, e o dedo só alcança o começo: as teclas que um TUI usa o tempo todo vêm primeiro.
describe("ordem das teclas", () => {
  test("KEYS começa com Esc, Tab, Ctrl, as quatro setas e Enter, nessa ordem", () => {
    expect(KEYS.slice(0, 8)).toEqual(["Esc", "Tab", "Ctrl", "←", "↓", "↑", "→", "Enter"]);
  });

  test("depois vêm Alt e os símbolos, e por último Home, End, PgUp e PgDn", () => {
    expect(KEYS.slice(8)).toEqual(["Alt", "/", "~", "|", "-", "Home", "End", "PgUp", "PgDn"]);
  });

  test("cada tecla aparece uma vez só", () => {
    expect(new Set(KEYS).size).toBe(KEYS.length);
  });

  // As divisórias da barra ficam entre os grupos: a primeira tela (360 px) mostra os dois primeiros inteiros.
  test("os grupos são essenciais, setas e Enter, Alt e símbolos, navegação; KEYS é a união deles", () => {
    expect(KEY_GROUPS.map((g) => g.length)).toEqual([3, 5, 5, 4]);
    expect(KEY_GROUPS.flat()).toEqual([...KEYS]);
  });
});

// O degradê da borda só avisa o que de fato está escondido: com as teclas todas à vista, ou rolada até o fim,
// o lado vazio não esfuma a última tecla (a de Enter, a 360 px, fica no limite da primeira tela).
describe("scrollFades", () => {
  test("tudo cabe: nenhum lado esfuma", () => {
    expect(scrollFades(0, 400, 400)).toEqual({ left: false, right: false });
    expect(scrollFades(0, 400, 380)).toEqual({ left: false, right: false });
  });

  test("no começo, com mais teclas à direita: só a direita", () => {
    expect(scrollFades(0, 360, 760)).toEqual({ left: false, right: true });
  });

  test("no meio: os dois lados", () => {
    expect(scrollFades(120, 360, 760)).toEqual({ left: true, right: true });
  });

  test("no fim: só a esquerda", () => {
    expect(scrollFades(400, 360, 760)).toEqual({ left: true, right: false });
  });

  test("meio pixel de folga do arredondamento não conta", () => {
    expect(scrollFades(0.4, 360, 760).left).toBe(false);
    expect(scrollFades(399.6, 360, 760).right).toBe(false);
    expect(scrollFades(0, 360, 360.6)).toEqual({ left: false, right: false });
  });
});

// U1: a sequência de ESC é escrita como \x1b no código, não com o byte literal.
describe("fonte", () => {
  test("nenhum byte ESC literal no código; a checagem usa \x1b", () => {
    expect(keybarSource.includes("\x1b")).toBe(false);
    expect(keybarSource.includes(String.raw`startsWith("\x1b")`)).toBe(true);
  });
});

describe("modo da barra de teclas", () => {
  const st = (v: string | null): Storage =>
    ({ getItem: () => v, setItem: () => undefined }) as unknown as Storage;

  test("fora de always/never volta para o padrão; storage bloqueado não estoura", () => {
    expect(loadKeybarMode(st("always"))).toBe("always");
    expect(loadKeybarMode(st("never"))).toBe("never");
    expect(loadKeybarMode(st("talvez"))).toBe("auto");
    expect(loadKeybarMode(null)).toBe("auto");
    const quebrado = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    } as unknown as Storage;
    expect(loadKeybarMode(quebrado)).toBe("auto");
    expect(() => saveKeybarMode(quebrado, "never")).not.toThrow();
  });

  test("salvar e ler de volta", () => {
    const m = new Map<string, string>();
    const ok = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    } as unknown as Storage;
    saveKeybarMode(ok, "always");
    expect(loadKeybarMode(ok)).toBe("always");
  });
});

describe("keybarOrder", () => {
  test("sem ações: os grupos com uma divisória entre eles", () => {
    expect(keybarOrder([])).toEqual([
      "Esc", "Tab", "Ctrl", SEP, "←", "↓", "↑", "→", "Enter", SEP, "Alt", "/", "~", "|", "-", SEP, "Home", "End", "PgUp", "PgDn",
    ]);
  });

  test("as ações vêm logo depois de Enter, num grupo só delas, na ordem pedida", () => {
    const o = keybarOrder([PASTE, COPY, ATTACH]);
    expect(o.slice(0, 15)).toEqual(["Esc", "Tab", "Ctrl", SEP, "←", "↓", "↑", "→", "Enter", SEP, PASTE, COPY, ATTACH, SEP, "Alt"]);
    expect(o.filter((k) => k !== SEP && !ACTIONS.includes(k))).toEqual([...KEYS]);
  });

  test("uma ação só (o clipe): o grupo é ela", () => {
    expect(keybarOrder([ATTACH]).slice(8, 13)).toEqual(["Enter", SEP, ATTACH, SEP, "Alt"]);
  });

  test("os marcadores não colidem com nenhuma tecla nem entre si", () => {
    for (const a of [SEP, ...ACTIONS]) expect(KEYS).not.toContain(a);
    expect(new Set(ACTIONS).size).toBe(ACTIONS.length);
  });

  // Colar e copiar são o que mais se usa no celular (o código do login, um trecho da resposta): vêm antes do clipe.
  test("ACTIONS: colar, copiar e o clipe, nessa ordem", () => {
    expect(ACTIONS).toEqual([PASTE, COPY, ATTACH]);
  });
});
