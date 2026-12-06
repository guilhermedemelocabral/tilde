import { describe, expect, test } from "vitest";
import { clip, endConfirmText, resumeFor } from "./risk";

describe("endConfirmText", () => {
  test("com o comando de retomada, diz como retomar", () => {
    const t = endConfirmText("vps", "Tilde", "claude --continue");
    expect(t).toContain("Dá para retomar depois com claude --continue");
  });

  test("sem o comando de retomada, não fala em retomar", () => {
    expect(endConfirmText("vps", "Tilde", "")).not.toMatch(/retom/i);
    expect(endConfirmText("vps", "Tilde", "   ")).not.toMatch(/retom/i);
  });

  test("diz o projeto e a máquina, e que o que roda será interrompido", () => {
    const t = endConfirmText("ryzen", "Videowall", "");
    expect(t).toContain("Videowall");
    expect(t).toContain("ryzen");
    expect(t).toContain("interrompido");
  });

  test("usa as palavras do glossário: projeto e máquina, nunca sessão ou alias", () => {
    const t = endConfirmText("mini", "api", "claude --continue");
    expect(t).toBe("Projeto api, máquina mini. O que estiver rodando será interrompido. Dá para retomar depois com claude --continue.");
    expect(t).not.toMatch(/sess[aã]o|alias|workspace/i);
  });

  test("sem projeto ou sem máquina, a frase não fica com buraco", () => {
    expect(endConfirmText("vps", "", "")).toBe("Máquina vps. O que estiver rodando será interrompido.");
    expect(endConfirmText("", "api", "")).toBe("Projeto api. O que estiver rodando será interrompido.");
    expect(endConfirmText("", "", "")).toBe("O que estiver rodando será interrompido.");
  });

  test("o comando aparece como veio, só sem espaços nas pontas", () => {
    expect(endConfirmText("vps", "api", "  claude --continue ")).toContain("com claude --continue.");
  });
});

describe("resumeFor", () => {
  const launchers = [
    { cmd: "", resume: "" },
    { cmd: "claude", resume: "claude --continue" },
    { cmd: "codex", resume: "" },
    { cmd: "gemini", resume: "gemini --resume" },
  ];

  test("acha o comando de retomada do lançador pela tarefa", () => {
    expect(resumeFor(launchers, "claude")).toBe("claude --continue");
    expect(resumeFor(launchers, "gemini")).toBe("gemini --resume");
  });

  test("shell puro, lançador sem retomada e comando desconhecido dão vazio", () => {
    expect(resumeFor(launchers, "")).toBe("");
    expect(resumeFor(launchers, "codex")).toBe("");
    expect(resumeFor(launchers, "vim")).toBe("");
    expect(resumeFor([], "claude")).toBe("");
  });

  test("dois lançadores com o mesmo comando: vale o que tem retomada", () => {
    expect(resumeFor([{ cmd: "claude", resume: "" }, { cmd: "claude", resume: "claude -c" }], "claude")).toBe("claude -c");
  });
});

describe("clip", () => {
  test("texto curto fica", () => {
    expect(clip("abc", 5)).toBe("abc");
    expect(clip("abcde", 5)).toBe("abcde");
  });

  test("texto longo corta com reticências e cabe no limite", () => {
    expect(clip("abcdefgh", 5)).toBe("abcd…");
  });

  test("não parte emoji ao meio", () => {
    const out = clip("😀😀😀😀😀😀", 4);
    expect(out).toBe("😀😀😀…");
    expect(Array.from(out)).toHaveLength(4);
  });

  test("limite pequeno demais: só as reticências", () => {
    expect(clip("abc", 0)).toBe("…");
    expect(clip("abc", 1)).toBe("…");
  });
});
