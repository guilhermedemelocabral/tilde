import { describe, expect, test } from "vitest";
import { HOSTKEY_HINT, HOSTKEYS_TITLE, aliasNameFromHost, isStale, machineIssue, offlineText, testMessage } from "./forms";

describe("aliasNameFromHost", () => {
  test("uses the first DNS label, lowercased", () => {
    expect(aliasNameFromHost("ryzen.tail1234.ts.net")).toBe("ryzen");
    expect(aliasNameFromHost("RYZEN")).toBe("ryzen");
  });

  test("keeps only a-z, 0-9 and hyphen", () => {
    expect(aliasNameFromHost("my_host.local")).toBe("myhost");
  });

  test("returns empty for IP literals", () => {
    expect(aliasNameFromHost("100.64.0.2")).toBe("");
    expect(aliasNameFromHost("fe80::1")).toBe("");
    expect(aliasNameFromHost("::1")).toBe("");
  });

  test("returns empty for blank input", () => {
    expect(aliasNameFromHost("")).toBe("");
  });
});

describe("testMessage", () => {
  const cases: Array<[string, string]> = [
    ["ok", "usuario@maquina"],
    ["refused", ""],
    ["auth", ""],
    ["timeout", ""],
    ["hostkey-unknown", ""],
    ["hostkey-mismatch", ""],
    ["error", "falha de rede"],
  ];

  test("covers all results with distinct non-empty text", () => {
    const texts = cases.map(([result, detail]) => testMessage({ result, detail }));
    for (const t of texts) expect(t.trim()).not.toBe("");
    expect(new Set(texts).size).toBe(texts.length);
  });

  test("ok and error include the detail", () => {
    expect(testMessage({ result: "ok", detail: "usuario@maquina" })).toBe("Conectou como usuario@maquina");
    expect(testMessage({ result: "error", detail: "falha de rede" })).toBe("Erro: falha de rede");
  });

  test("error without detail still says something", () => {
    expect(testMessage({ result: "error", detail: "" })).toBe("Erro: falha desconhecida");
  });
});

describe("isStale", () => {
  test("is false while the address is unchanged (ignoring outer spaces)", () => {
    expect(isStale("ssh://a@b", "ssh://a@b")).toBe(false);
    expect(isStale("ssh://a@b", "  ssh://a@b ")).toBe(false);
  });

  test("is true once the address changed", () => {
    expect(isStale("ssh://a@b", "ssh://a@c")).toBe(true);
    expect(isStale("ssh://a@b", "")).toBe(true);
  });
});

// O motor escreve o erro de uma máquina fora do ar como "sem conexão: <código>" (sshx.Classify). O menu
// mostra o texto de testMessage, não o código cru.
describe("machineIssue", () => {
  test("chave de servidor nova: o texto do teste e a ação Confiar…", () => {
    const i = machineIssue("sem conexão: hostkey-unknown");
    expect(i.text).toBe(testMessage({ result: "hostkey-unknown", detail: "" }));
    expect(i.trust).toBe(true);
    expect(i.text).not.toContain("hostkey");
  });

  test("identidade mudou: explica e aponta o ⚙, sem oferecer confiar", () => {
    const i = machineIssue("sem conexão: hostkey-mismatch");
    expect(i.text).toContain(testMessage({ result: "hostkey-mismatch", detail: "" }));
    expect(i.text).toContain("⚙");
    expect(i.text).toContain(HOSTKEY_HINT);
    expect(i.trust).toBe(false);
    expect(i.text).not.toContain("hostkey");
  });

  test("recusada, chave não autorizada e tempo esgotado também viram o texto do teste", () => {
    expect(machineIssue("sem conexão: refused")).toEqual({ text: "Conexão recusada", trust: false });
    expect(machineIssue("sem conexão: auth")).toEqual({ text: "Chave não autorizada nesse servidor", trust: false });
    expect(machineIssue("sem conexão: timeout")).toEqual({ text: "Sem resposta (tempo esgotado)", trust: false });
  });

  test("erro sem classe: sem conexão, sem o código cru", () => {
    expect(machineIssue("sem conexão: error")).toEqual({ text: "Sem conexão", trust: false });
  });

  test("outros erros do motor ficam como vieram", () => {
    const raw = "tmux não instalado em vps: sudo apt-get install -y tmux";
    expect(machineIssue(raw)).toEqual({ text: raw, trust: false });
    expect(machineIssue("sem conexão")).toEqual({ text: "sem conexão", trust: false });
    expect(machineIssue("")).toEqual({ text: "", trust: false });
  });

  test("código desconhecido não vira texto inventado", () => {
    expect(machineIssue("sem conexão: coisa-nova")).toEqual({ text: "sem conexão: coisa-nova", trust: false });
  });

  test("espaços nas pontas não atrapalham", () => {
    expect(machineIssue("  sem conexão: hostkey-unknown ").trust).toBe(true);
  });
});

// A dica do erro de identidade aponta a seção de ⚙ pelo nome que ela tem na tela (um nome só, em português).
describe("seção das chaves das máquinas", () => {
  test("o título é em português e a dica do erro aponta para ele", () => {
    expect(HOSTKEYS_TITLE).toBe("Chaves das máquinas");
    expect(HOSTKEY_HINT).toBe(`Para liberar: ⚙ → ${HOSTKEYS_TITLE} → Esquecer`);
    expect(HOSTKEY_HINT).not.toMatch(/host keys/i);
  });
});

// Faixa do terminal com a máquina da aba fora do ar: o mesmo texto do menu, sem "sem conexão" duas vezes e sem o
// código do motor. Servidor novo aponta o "Confiar…" do menu.
describe("offlineText", () => {
  test("servidor novo: aponta o Confiar… da linha da máquina no menu, sem o código", () => {
    const t = offlineText("vps", "sem conexão: hostkey-unknown");
    expect(t).toBe("Sem conexão com vps. Servidor novo: no menu, use Confiar… na linha da máquina.");
    expect(t).not.toMatch(/hostkey/);
  });

  test("erro sem classe: só uma vez sem conexão", () => {
    expect(offlineText("vps", "sem conexão: error")).toBe("Sem conexão com vps.");
  });

  test("os outros códigos viram o texto do teste de endereço", () => {
    expect(offlineText("ryzen", "sem conexão: refused")).toBe("Sem conexão com ryzen. Conexão recusada.");
    expect(offlineText("ryzen", "sem conexão: timeout")).toBe("Sem conexão com ryzen. Sem resposta (tempo esgotado).");
    const mismatch = offlineText("mini", "sem conexão: hostkey-mismatch");
    expect(mismatch).toBe(`Sem conexão com mini. A identidade do servidor mudou. ${HOSTKEY_HINT}.`);
    expect(mismatch).not.toContain("Confiar");
  });

  test("erro do motor sem código: vem depois, uma vez só", () => {
    expect(offlineText("vps", "tmux não instalado em vps: sudo apt-get install -y tmux")).toBe(
      "Sem conexão com vps. tmux não instalado em vps: sudo apt-get install -y tmux.",
    );
    expect(offlineText("vps", "sem conexão")).toBe("Sem conexão com vps.");
    expect(offlineText("vps", "sem conexão: coisa-nova")).toBe("Sem conexão com vps. coisa-nova.");
    expect(offlineText("vps", "")).toBe("Sem conexão com vps.");
  });
});
