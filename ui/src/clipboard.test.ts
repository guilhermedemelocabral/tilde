import { describe, expect, test, vi } from "vitest";
import { OSC52_MAX, copyText, joinWrappedUrl, osc52Text } from "./clipboard";

// tmux (set-clipboard external, terminal-features xterm*:clipboard) manda o que copiou como OSC 52:
// ESC ] 52 ; <seleção> ; <base64> BEL. O xterm entrega ao gancho só o que vem depois de "52;".
const b64 = (s: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe("osc52Text: o texto que o tmux copiou", () => {
  test("o formato que o tmux 3.5 manda (seleção vazia), medido na VPS", () => {
    expect(osc52Text(";b2xhLWNsaXBib2FyZA==")).toBe("ola-clipboard");
  });

  test("com seleção c, p ou s o texto é o mesmo", () => {
    expect(osc52Text(`c;${b64("abc")}`)).toBe("abc");
    expect(osc52Text(`p;${b64("abc")}`)).toBe("abc");
    expect(osc52Text(`cs;${b64("abc")}`)).toBe("abc");
  });

  test("acentos e símbolos voltam inteiros (UTF-8)", () => {
    expect(osc52Text(`c;${b64("ação ✓ https://x.y/?a=1&b=ç")}`)).toBe("ação ✓ https://x.y/?a=1&b=ç");
  });

  test("pergunta ('?') nunca é respondida: o programa não lê a área de transferência", () => {
    expect(osc52Text("c;?")).toBeNull();
  });

  test("vazio, sem ponto e vírgula ou base64 quebrado: nada é copiado", () => {
    expect(osc52Text("c;")).toBeNull();
    expect(osc52Text("abc")).toBeNull();
    expect(osc52Text("c;%%%")).toBeNull();
  });

  test("seleção com letra estranha não vale", () => {
    expect(osc52Text(`z;${b64("abc")}`)).toBeNull();
  });

  test("acima do limite não copia", () => {
    expect(osc52Text(`c;${"A".repeat(OSC52_MAX + 4)}`)).toBeNull();
  });
});

// O programa desenha a URL de login em várias fileiras da tela (quebra dele, não do terminal), e o tmux copia
// fileira por fileira. Medido em 21/11 com 106 colunas: o claude 2.1.325 enche as 106 e o agy 1.5.13 recua 1 e
// enche até a 105. wrap desenha a URL como eles e devolve o que o tmux entrega depois do arrasto.
function wrap(url: string, cols: number, indent: number, pad: number): string {
  const width = cols - indent - pad;
  const rows: string[] = [];
  for (let i = 0; i < url.length; i += width) rows.push(" ".repeat(indent) + url.slice(i, i + width));
  return rows.join("\n");
}

const LOGIN_URL =
  "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=0000000000000-abcdefghijklmnopqrstuvwxyz012345" +
  ".apps.googleusercontent.com&code_challenge=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdEfG&code_challenge_method=S256" +
  "&prompt=consent&redirect_uri=https%3A%2F%2Fexample.test%2Foauth-callback&response_type=code" +
  "&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.email+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.profile" +
  "+openid&state=AbCdEfGhIjKlMnOpQrStUv";

describe("joinWrappedUrl: a URL que o programa quebrou em fileiras volta inteira", () => {
  test("como o claude desenha (sem recuo, até a última coluna)", () => {
    const copied = wrap(LOGIN_URL, 106, 0, 0);
    expect(copied.split("\n").length).toBeGreaterThan(3);
    expect(joinWrappedUrl(copied, 106)).toBe(LOGIN_URL);
  });

  test("como o agy desenha (recuo de 1 em cada fileira): sem quebra e sem espaço no meio", () => {
    expect(joinWrappedUrl(wrap(LOGIN_URL, 106, 1, 0), 106)).toBe(LOGIN_URL);
  });

  test("o agy de verdade: recuo de 1 e fileiras que param uma coluna antes da borda", () => {
    const copied = wrap(LOGIN_URL, 106, 1, 1);
    expect(copied.split("\n")[0].length).toBe(105);
    expect(joinWrappedUrl(copied, 106)).toBe(LOGIN_URL);
  });

  test("fileiras que param duas colunas antes da borda não são uma URL quebrada pelo programa", () => {
    const copied = wrap(LOGIN_URL, 106, 0, 2);
    expect(joinWrappedUrl(copied, 106)).toBe(copied);
  });

  test("arrasto que começou depois do recuo: a primeira fileira vem mais curta que as outras", () => {
    const copied = wrap(LOGIN_URL, 106, 1, 0).slice(1);
    expect(joinWrappedUrl(copied, 106)).toBe(LOGIN_URL);
  });

  test("arrasto que pegou a fileira vazia de cima e a de baixo", () => {
    expect(joinWrappedUrl(`\n${wrap(LOGIN_URL, 106, 0, 0)}\n`, 106)).toBe(LOGIN_URL);
  });

  test("duas fileiras: junta quando a primeira vai até a borda da tela", () => {
    const url = LOGIN_URL.slice(0, 150);
    expect(joinWrappedUrl(wrap(url, 106, 0, 0), 106)).toBe(url);
  });

  test("tela estreita (47 colunas, o celular fechado)", () => {
    expect(joinWrappedUrl(wrap(LOGIN_URL, 47, 0, 0), 47)).toBe(LOGIN_URL);
  });

  test("uma fileira só fica como está", () => {
    expect(joinWrappedUrl("https://x.y/?a=1", 106)).toBe("https://x.y/?a=1");
  });

  test("lista de endereços, um por linha, não é uma URL quebrada", () => {
    const list = "https://example.com/a1\nhttps://example.com/a2\nhttps://example.com/a3";
    expect(joinWrappedUrl(list, 22)).toBe(list);
  });

  test("endereço curto seguido de outra linha: a primeira fileira não chegou à borda", () => {
    const text = "https://example.com/pagina\nfeito";
    expect(joinWrappedUrl(text, 106)).toBe(text);
  });

  test("fileiras do meio de larguras diferentes não são a mesma URL", () => {
    const text = `https://example.com/${"a".repeat(86)}\n${"b".repeat(106)}\n${"c".repeat(104)}\nfim`;
    expect(joinWrappedUrl(text, 106)).toBe(text);
  });

  test("texto com espaço no meio de uma fileira fica como está", () => {
    const text = `${wrap(LOGIN_URL, 106, 0, 0)}\n Paste code here if prompted >`;
    expect(joinWrappedUrl(text, 106)).toBe(text);
  });

  test("texto comum de várias linhas fica como está", () => {
    const text = "git status\ngit add -A\ngit commit";
    expect(joinWrappedUrl(text, 106)).toBe(text);
  });
});

describe("copyText: grava na área de transferência", () => {
  test("página segura sem a ponte do aplicativo (localhost): usa a API do navegador e não precisa do execCommand", async () => {
    const writeText = vi.fn(async () => {});
    const execCopy = vi.fn(() => true);
    expect(await copyText("x", { secure: true, writeText, execCopy })).toBe(true);
    expect(writeText).toHaveBeenCalledWith("x");
    expect(execCopy).not.toHaveBeenCalled();
  });

  test("a API recusa (sem foco, sem permissão): tenta o execCommand", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("NotAllowedError");
    });
    const execCopy = vi.fn(() => true);
    expect(await copyText("x", { secure: true, writeText, execCopy })).toBe(true);
    expect(execCopy).toHaveBeenCalledWith("x");
  });

  test("http num IP da Tailscale (a web do PC) não é contexto seguro: vai direto ao execCommand", async () => {
    const execCopy = vi.fn(() => true);
    expect(await copyText("x", { secure: false, writeText: undefined, execCopy })).toBe(true);
    expect(execCopy).toHaveBeenCalledWith("x");
  });

  test("o execCommand recusa (sem gesto recente): devolve false", async () => {
    expect(await copyText("x", { secure: false, writeText: undefined, execCopy: () => false })).toBe(false);
  });

  test("no aplicativo a ponte grava, e a API do navegador nem é chamada", async () => {
    const native = vi.fn(() => true);
    const writeText = vi.fn(async () => {});
    const execCopy = vi.fn(() => true);
    expect(await copyText("x", { secure: true, writeText, execCopy, native })).toBe(true);
    expect(native).toHaveBeenCalledWith("x");
    expect(writeText).not.toHaveBeenCalled();
    expect(execCopy).not.toHaveBeenCalled();
  });

  test("a ponte recusa ou estoura: segue para a API do navegador", async () => {
    const writeText = vi.fn(async () => {});
    const execCopy = vi.fn(() => true);
    expect(await copyText("x", { secure: true, writeText, execCopy, native: () => false })).toBe(true);
    const boom = (): boolean => {
      throw new Error("sem foco");
    };
    expect(await copyText("y", { secure: true, writeText, execCopy, native: boom })).toBe(true);
    expect(writeText.mock.calls).toEqual([["x"], ["y"]]);
  });

  test("texto vazio não grava nada", async () => {
    const execCopy = vi.fn(() => true);
    expect(await copyText("", { secure: false, writeText: undefined, execCopy })).toBe(false);
    expect(execCopy).not.toHaveBeenCalled();
  });
});
