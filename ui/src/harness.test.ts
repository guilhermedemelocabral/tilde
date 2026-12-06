import { describe, expect, test } from "vitest";
import type { Launcher, Session, SessionState } from "./api";
import { atPrompt, chipDropsFocus, chipStatusText, chipToggle, guardActive, harnessInput, harnessLaunchers, harnessView, promptReady, runningAgent } from "./harness";

describe("harness", () => {
  test("harnessLaunchers: só os que têm comando, ordem mantida", () => {
    expect(
      harnessLaunchers([
        { name: "claude", cmd: "claude", resume: "claude --continue" },
        { name: "shell", cmd: "", resume: "" },
        { name: "x", cmd: "   ", resume: "" },
        { name: "agy", cmd: "agy", resume: "agy --continue" },
      ]).map((l) => l.name),
    ).toEqual(["claude", "agy"]);
  });

  test("harnessInput: Ctrl+U, comando, Enter", () => {
    expect(harnessInput("claude")).toBe("\x15claude\r");
  });

  test("atPrompt: só o estado shell", () => {
    expect(atPrompt("shell")).toBe(true);
    for (const s of ["working", "waiting", "interrupted", "offline", ""] as const) expect(atPrompt(s)).toBe(false);
  });

  const SENT = 100_000;

  test("promptReady (a): sem envio, vale atPrompt", () => {
    expect(promptReady("shell", null, 0, SENT)).toBe(true);
    expect(promptReady("working", null, 0, SENT)).toBe(false);
  });

  test("promptReady (b): envio recente, listagem anterior ao envio: não pronto", () => {
    expect(promptReady("shell", SENT, SENT - 1, SENT + 500)).toBe(false);
  });

  test("promptReady (c): listagem nova ainda em shell, menos de 10 s: não pronto", () => {
    expect(promptReady("shell", SENT, SENT + 1000, SENT + 9_000)).toBe(false);
  });

  test("promptReady (d): mais de 10 s depois, shell: pronto", () => {
    expect(promptReady("shell", SENT, SENT + 1000, SENT + 10_001)).toBe(true);
    expect(promptReady("shell", SENT, SENT - 1, SENT + 10_000)).toBe(true);
  });

  test("promptReady (e): listagem nova mostra programa: não pronto e a guarda cai", () => {
    expect(promptReady("working", SENT, SENT + 1000, SENT + 2000)).toBe(false);
    expect(guardActive(SENT, "working", SENT + 1000, SENT + 2000)).toBe(false);
  });
});

// §7: com um agente rodando, a barra de harness recolhe para um chip "<agente> rodando ▸"; o ▸ a abre.
const LAUNCHERS: Launcher[] = [
  { name: "claude", cmd: "claude", resume: "claude --continue" },
  { name: "agy", cmd: "agy", resume: "agy --continue" },
];

function ses(state: SessionState, cmd: string, label = "x", id = "s1", ws = "w1"): Session {
  return { id, workspaceId: ws, label, cmd, order: 0, archived: false, state, cols: 80, rows: 24, created: "", title: "", titleManual: false, activity: "" };
}

describe("runningAgent (quem roda na tarefa)", () => {
  test("trabalhando ou esperando, com comando de lançador: o nome do lançador", () => {
    expect(runningAgent(ses("working", "claude", "claude"), LAUNCHERS)).toBe("claude");
    expect(runningAgent(ses("waiting", "agy", "agy"), LAUNCHERS)).toBe("agy");
  });

  test("o nome é o do lançador, não o rótulo numerado da tarefa (claude 2)", () => {
    expect(runningAgent(ses("working", "claude", "claude 2"), LAUNCHERS)).toBe("claude");
  });

  test("comando que nenhum lançador tem mais (renomeado ou apagado): o rótulo da tarefa", () => {
    expect(runningAgent(ses("working", "codex", "codex"), LAUNCHERS)).toBe("codex");
  });

  test("shell padrão (cmd vazio) nunca vira chip, mesmo trabalhando", () => {
    expect(runningAgent(ses("working", "", "shell"), LAUNCHERS)).toBeNull();
    expect(runningAgent(ses("waiting", "", "shell 2"), LAUNCHERS)).toBeNull();
  });

  test("no prompt, interrompida, fora do ar ou sem estado: a barra fica inteira", () => {
    for (const st of ["shell", "interrupted", "offline", ""] as const) expect(runningAgent(ses(st, "claude", "claude"), LAUNCHERS), st).toBeNull();
  });

  test("sem tarefa na tela: nada", () => {
    expect(runningAgent(null, LAUNCHERS)).toBeNull();
  });
});

describe("harnessView (barra, chip ou chip aberto)", () => {
  const working = ses("working", "claude", "claude");

  test("sem agente rodando: a barra inteira, e o aberto esquecido", () => {
    expect(harnessView(ses("shell", "claude", "claude"), LAUNCHERS, "w1/s1")).toEqual({ shape: "bar", agent: null, openFor: null });
    expect(harnessView(null, LAUNCHERS, null)).toEqual({ shape: "bar", agent: null, openFor: null });
  });

  test("agente rodando: recolhe para o chip", () => {
    expect(harnessView(working, LAUNCHERS, null)).toEqual({ shape: "chip", agent: "claude", openFor: null });
  });

  test("o ▸ tocado nesta tarefa: chip aberto (a barra à vista ao lado dele)", () => {
    expect(harnessView(working, LAUNCHERS, "w1/s1")).toEqual({ shape: "open", agent: "claude", openFor: "w1/s1" });
  });

  test("aberto em outra tarefa não vale aqui, e é esquecido (a volta recolhe de novo)", () => {
    expect(harnessView(working, LAUNCHERS, "w1/s9")).toEqual({ shape: "chip", agent: "claude", openFor: null });
  });

  test("trabalhando e esperando se alternam sem mexer no aberto (a barra não pisca a cada volta do agente)", () => {
    expect(harnessView(ses("waiting", "claude", "claude"), LAUNCHERS, "w1/s1").shape).toBe("open");
    expect(harnessView(ses("working", "claude", "claude"), LAUNCHERS, "w1/s1").shape).toBe("open");
  });
});

describe("chipToggle (o ▸ abre, o ◂ fecha)", () => {
  const working = ses("working", "claude", "claude");

  test("recolhido: abre nesta tarefa", () => {
    expect(chipToggle(harnessView(working, LAUNCHERS, null), working)).toBe("w1/s1");
  });

  test("aberto: recolhe", () => {
    expect(chipToggle(harnessView(working, LAUNCHERS, "w1/s1"), working)).toBeNull();
  });

  test("sem chip (barra inteira) ou sem tarefa: nada a abrir", () => {
    expect(chipToggle(harnessView(ses("shell", "", "shell"), LAUNCHERS, null), ses("shell", "", "shell"))).toBeNull();
    expect(chipToggle(harnessView(null, LAUNCHERS, null), null)).toBeNull();
  });
});

// Revisão da Tarefa 13: o agente parou com o foco no chip; o chip some (barra inteira) e o foco cairia no body.
describe("chipDropsFocus (o foco sai do chip que vai sumir)", () => {
  test("barra inteira com o foco no chip: o foco vai embora (para o terminal)", () => {
    expect(chipDropsFocus("bar", true)).toBe(true);
  });

  test("chip à vista (recolhido ou aberto), ou foco em outro lugar: nada a fazer", () => {
    expect(chipDropsFocus("chip", true)).toBe(false);
    expect(chipDropsFocus("open", true)).toBe(false);
    expect(chipDropsFocus("bar", false)).toBe(false);
  });
});

describe("runningAgent: comando só de espaços é o shell padrão", () => {
  test("cmd \"  \" não vira chip (harnessLaunchers também ignora o comando em branco)", () => {
    expect(runningAgent(ses("working", "  ", "x"), LAUNCHERS)).toBeNull();
  });
});

describe("chipStatusText (estado do agente no chip)", () => {
  test("mostra esperando você quando o agente aguarda entrada e rodando nos demais estados ativos", () => {
    expect(chipStatusText("waiting")).toBe("esperando você");
    expect(chipStatusText("working")).toBe("rodando");
    expect(chipStatusText(null)).toBe("rodando");
  });
});
