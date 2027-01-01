import { describe, expect, test } from "vitest";
import type { Machine, Session, WorkspaceView } from "./api";
import { filterSwitcher, switcherItems } from "./quick-switcher";

const ses = (id: string, wsId: string, label: string, state: Session["state"], title = ""): Session => ({
  id,
  workspaceId: wsId,
  label,
  cmd: state === "shell" ? "" : "claude",
  order: 0,
  archived: false,
  state,
  cols: 80,
  rows: 24,
  created: "",
  title,
  titleManual: false,
  activity: "",
});

const view = (id: string, label: string, alias: string, dir: string, sessions: Session[], error = ""): WorkspaceView => ({
  workspace: { id, label, alias, dir, order: 0 },
  sessions,
  archived: [],
  error,
});

describe("switcherItems", () => {
  const machines: Machine[] = [
    {
      alias: "vps",
      error: "",
      external: [{ name: "deploy", activity: "", windows: 1, command: "htop", path: "/srv/app" }],
    },
    { alias: "mini", error: "" },
  ];
  const views: WorkspaceView[] = [
    view("w1", "App", "vps", "/srv/app", [
      ses("s1", "w1", "claude", "working", "Refatorar API"),
      ses("s2", "w1", "codex", "waiting", "Aprovar migração"),
    ]),
    view("w2", "Docs", "mini", "/home/docs", [ses("s3", "w2", "shell", "shell")]),
  ];

  test("ordena waiting, demais tarefas, tmux externo, projetos e ações", () => {
    const items = switcherItems(machines, views, true);
    expect(items.map((x) => `${x.group}:${x.label}`)).toEqual([
      "waiting:Aprovar migração",
      "task:Refatorar API",
      "task:Docs · shell",
      "external:deploy",
      "project:App",
      "project:Docs",
      "action:Mural",
      "action:Nova tarefa",
      "action:Configurações",
      "action:Atalhos de teclado",
    ]);
  });

  test("omite Mural quando wallOk=false", () => {
    const items = switcherItems(machines, views, false);
    expect(items.some((x) => x.action.kind === "wall")).toBe(false);
    expect(items.some((x) => x.action.kind === "new-task")).toBe(true);
    expect(items.some((x) => x.action.kind === "settings")).toBe(true);
  });

  test("gera tab externa com prefixo ext:<alias>", () => {
    const items = switcherItems(machines, views, false);
    const ext = items.find((x) => x.group === "external");
    expect(ext?.state).toBe("shell");
    expect(ext?.action).toEqual({ kind: "external", tab: { wsId: "ext:vps", sid: "deploy" } });
  });
});

describe("filterSwitcher", () => {
  const machines: Machine[] = [
    { alias: "vps", error: "", external: [{ name: "build", activity: "", windows: 1, command: "make", path: "/srv" }] },
  ];
  const views: WorkspaceView[] = [
    view("w1", "Configuração", "vps", "/srv/cfg", [ses("s1", "w1", "claude", "waiting", "Análise do botão")]),
  ];
  const items = switcherItems(machines, views, true);

  test("busca vazia retorna todos os itens", () => {
    expect(filterSwitcher(items, "")).toEqual(items);
    expect(filterSwitcher(items, "   ")).toEqual(items);
  });

  test("casa sem acento nem caixa em label, sub e máquina", () => {
    expect(filterSwitcher(items, "analise").map((x) => x.id)).toEqual(["t:w1/s1"]);
    expect(filterSwitcher(items, "CONFIGURACAO").map((x) => x.id)).toEqual(["t:w1/s1", "p:w1"]);
    expect(filterSwitcher(items, "vps").map((x) => x.id)).toEqual(["t:w1/s1", "ext:vps/build", "p:w1"]);
    expect(filterSwitcher(items, "make").map((x) => x.id)).toEqual(["ext:vps/build"]);
  });
});
