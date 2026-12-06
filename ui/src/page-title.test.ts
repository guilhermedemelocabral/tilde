import { describe, expect, test } from "vitest";
import type { Session, WorkspaceView } from "./api";
import { pageTitle, waitingCount } from "./page-title";

function session(id: string, state: Session["state"]): Session {
  return {
    id,
    workspaceId: "",
    label: "Claude",
    cmd: "claude",
    order: 0,
    archived: false,
    state,
    cols: 0,
    rows: 0,
    created: "2026-11-01T00:00:00Z",
    title: "",
    titleManual: false,
    activity: "",
  };
}

function view(id: string, sessions: Session[], archived: Session[] = []): WorkspaceView {
  return { workspace: { id, label: id, alias: "vps", dir: "/x", order: 0 }, sessions, archived, error: "" };
}

describe("pageTitle", () => {
  test("nenhuma tarefa esperando: só o nome", () => {
    expect(pageTitle(0)).toBe("Tilde");
  });

  test("N esperando: (N) antes do nome", () => {
    expect(pageTitle(1)).toBe("(1) Tilde");
    expect(pageTitle(2)).toBe("(2) Tilde");
    expect(pageTitle(12)).toBe("(12) Tilde");
  });

  test("número inválido não aparece", () => {
    expect(pageTitle(-1)).toBe("Tilde");
    expect(pageTitle(Number.NaN)).toBe("Tilde");
  });
});

describe("waitingCount", () => {
  test("conta as tarefas esperando em todos os projetos", () => {
    const views = [
      view("a", [session("1", "waiting"), session("2", "working"), session("3", "shell")]),
      view("b", [session("4", "waiting")]),
      view("c", []),
    ];
    expect(waitingCount(views)).toBe(2);
  });

  test("arquivadas não contam; sem lista dá 0", () => {
    expect(waitingCount([view("a", [], [session("1", "waiting")])])).toBe(0);
    expect(waitingCount([])).toBe(0);
  });
});
