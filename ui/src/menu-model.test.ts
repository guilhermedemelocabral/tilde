import { describe, expect, test } from "vitest";
import {
  MENU_W_MAX,
  MENU_W_MIN,
  MENU_W_STEP,
  SHOW_FIRST,
  agentLabel,
  clampMenuWidth,
  emptyNote,
  firstListState,
  countWaiting,
  cutList,
  defaultMenuWidth,
  isUnread,
  loadMenuWidth,
  saveMenuWidth,
  loadMode,
  loadSeen,
  markSeen,
  matches,
  mergeSeen,
  normalize,
  projectList,
  recentList,
  relTime,
  saveMode,
  saveSeen,
  seedSeen,
  taskKey,
  unreadList,
  waitBadge,
  waitText,
} from "./menu-model";
import type { Machine, Session, SessionState, WorkspaceView } from "./api";

const NOW = Date.parse("2026-11-02T12:00:00Z");

function session(id: string, over: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: "",
    label: "Claude",
    cmd: "claude",
    order: 0,
    archived: false,
    state: "shell",
    cols: 0,
    rows: 0,
    created: "2026-11-01T00:00:00Z",
    title: "",
    titleManual: false,
    activity: "",
    ...over,
  };
}

function view(id: string, label: string, alias: string, order: number, sessions: Session[] = []): WorkspaceView {
  return {
    workspace: { id, label, alias, dir: "/x", order },
    sessions: sessions.map((s) => ({ ...s, workspaceId: id })),
    archived: [],
    error: "",
  };
}

const machine = (alias: string, error = ""): Machine => ({ alias, error });

// Storage falso: guarda strings; `broken` faz toda chamada lançar.
function fakeStorage(init: Record<string, string> = {}): Storage & { data: Record<string, string> } {
  const data: Record<string, string> = { ...init };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  } as unknown as Storage & { data: Record<string, string> };
}

const brokenStorage = {
  getItem: () => {
    throw new Error("bloqueado");
  },
  setItem: () => {
    throw new Error("bloqueado");
  },
} as unknown as Storage;

describe("relTime", () => {
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  test("vazio e lixo dão vazio", () => {
    expect(relTime("", NOW)).toBe("");
    expect(relTime("lixo", NOW)).toBe("");
  });
  test("faixas: agora, min, h, d", () => {
    expect(relTime(ago(30_000), NOW)).toBe("agora");
    expect(relTime(ago(5 * 60_000), NOW)).toBe("5 min");
    expect(relTime(ago(3 * 3_600_000), NOW)).toBe("3h");
    expect(relTime(ago(2 * 86_400_000), NOW)).toBe("2d");
    expect(relTime(ago(14 * 86_400_000), NOW)).toBe("14d");
  });
  test("horário no futuro dá agora", () => {
    expect(relTime(new Date(NOW + 5 * 60_000).toISOString(), NOW)).toBe("agora");
  });
  test("viradas de faixa: 59 s, 60 s, 59 min, 60 min, 23 h, 24 h", () => {
    expect(relTime(ago(59_000), NOW)).toBe("agora");
    expect(relTime(ago(60_000), NOW)).toBe("1 min");
    expect(relTime(ago(59 * 60_000), NOW)).toBe("59 min");
    expect(relTime(ago(60 * 60_000), NOW)).toBe("1h");
    expect(relTime(ago(23 * 3_600_000), NOW)).toBe("23h");
    expect(relTime(ago(24 * 3_600_000), NOW)).toBe("1d");
  });
});

describe("normalize e matches", () => {
  test("normalize tira acento e caixa", () => {
    expect(normalize("Animação")).toBe("animacao");
    expect(normalize("INÍCIO")).toBe("inicio");
  });
  test("matches", () => {
    expect(matches("VPS", "api-loja", "vps")).toBe(true);
    expect(matches("", "x")).toBe(true);
    expect(matches("zz", "a", "b")).toBe(false);
  });
  test("matches ignora acento nos dois lados e espaço nas pontas", () => {
    expect(matches("animacao", "Animação do logo")).toBe(true);
    expect(matches("ANIMAÇÃO", "animacao")).toBe(true);
    expect(matches("  vps ", "vps")).toBe(true);
    expect(matches("   ", "x")).toBe(true);
  });
  test("matches sem campos não casa uma busca preenchida", () => {
    expect(matches("a")).toBe(false);
    expect(matches("")).toBe(true);
  });
});

describe("taskKey e constantes", () => {
  test("taskKey junta com barra", () => {
    expect(taskKey("w1", "s9")).toBe("w1/s9");
  });
  test("SHOW_FIRST é 5", () => {
    expect(SHOW_FIRST).toBe(5);
  });
});

describe("isUnread", () => {
  const T1 = "2026-11-02T10:00:00Z";
  const T2 = "2026-11-02T11:00:00Z";
  const T3 = "2026-11-02T12:00:00Z";
  const withState = (state: SessionState, activity = "") => session("s1", { state, activity });

  test("esperando você é não lida com qualquer seen", () => {
    expect(isUnread(withState("waiting"), "w1/s1", null)).toBe(true);
    expect(isUnread(withState("waiting"), "w1/s1", {})).toBe(true);
    expect(isUnread(withState("waiting", T1), "w1/s1", { "w1/s1": T3 })).toBe(true);
  });
  test("seen nulo (primeira vez no aparelho): tudo lido", () => {
    expect(isUnread(withState("shell"), "w1/s1", null)).toBe(false);
    expect(isUnread(withState("shell", T2), "w1/s1", null)).toBe(false);
    expect(isUnread(withState("working", T2), "w1/s1", null)).toBe(false);
  });
  test("seen sem a chave e com atividade: não lida", () => {
    expect(isUnread(withState("shell", T2), "w1/s1", {})).toBe(true);
    expect(isUnread(withState("shell", T2), "w1/s1", { "w1/outra": T3 })).toBe(true);
  });
  test("visto antes da atividade: não lida; igual ou depois: lida", () => {
    expect(isUnread(withState("shell", T2), "w1/s1", { "w1/s1": T1 })).toBe(true);
    expect(isUnread(withState("shell", T2), "w1/s1", { "w1/s1": T2 })).toBe(false);
    expect(isUnread(withState("shell", T2), "w1/s1", { "w1/s1": T3 })).toBe(false);
  });
  test("compara pelo instante, não pelo texto (fusos diferentes)", () => {
    // 11:00Z == 08:00-03:00
    expect(isUnread(withState("shell", T2), "w1/s1", { "w1/s1": "2026-11-02T08:00:00-03:00" })).toBe(false);
    expect(isUnread(withState("shell", T2), "w1/s1", { "w1/s1": "2026-11-02T07:59:00-03:00" })).toBe(true);
  });
  test("atividade vazia: lida, com ou sem chave", () => {
    expect(isUnread(withState("shell", ""), "w1/s1", {})).toBe(false);
    expect(isUnread(withState("shell", ""), "w1/s1", { "w1/s1": T1 })).toBe(false);
  });
  test("chave que existe só no protótipo conta como ausente", () => {
    expect(isUnread(withState("shell", T2), "constructor", {})).toBe(true);
  });
});

// Cenário: 3 máquinas, 6 projetos, mais a pasta de início (~) do mini e a do vps.
function scenario() {
  const machines = [machine("vps"), machine("mini"), machine("ryzen", "sem conexão")];
  const views = [
    // índice 0: mini/zeta, order 1
    view("w1", "zeta", "mini", 1, [session("a", { title: "Ajuste de cores", activity: "2026-11-02T11:00:00Z" })]),
    // 1: vps/api-loja, order 0
    view("w2", "api-loja", "vps", 0, [
      session("b", { title: "Revisar gateway", activity: "2026-11-02T09:00:00Z" }),
      session("c", { title: "Corrigir rota", state: "waiting", activity: "2026-11-02T08:00:00Z" }),
    ]),
    // 2: mini/Feira Livre, order 0
    view("w3", "Feira Livre", "mini", 0, [
      session("d", { title: "Lista de barracas", activity: "2026-11-02T10:00:00Z" }),
      session("e", { title: "Planilha de preços", activity: "" }),
    ]),
    // 3: vps/pier, order 1, sem tarefas
    view("w4", "pier", "vps", 1, []),
    // 4: mini/~ com tarefas
    view("w5", "~", "mini", 2, [session("f", { title: "Conversa solta", activity: "2026-11-02T11:30:00Z" })]),
    // 5: vps/~ sem tarefas
    view("w6", "~", "vps", 2, []),
    // 6: ryzen/fotos, order 0
    view("w7", "fotos", "ryzen", 0, [session("g", { title: "Legendas", label: "Codex", activity: "2026-11-01T12:00:00Z" })]),
  ];
  return { machines, views };
}

describe("projectList", () => {
  const seen = {};

  test("ordem: máquinas na ordem de machines, pastas por order", () => {
    const { machines, views } = scenario();
    const { projects } = projectList(machines, views, "", seen);
    expect(projects.map((p) => `${p.machine}/${p.view.workspace.label}`)).toEqual([
      "vps/api-loja",
      "vps/pier",
      "mini/Feira Livre",
      "mini/zeta",
      "ryzen/fotos",
    ]);
  });

  test("a ~ com tarefas vai para loose (início + alias); sem tarefas some", () => {
    const { machines, views } = scenario();
    const { projects, loose } = projectList(machines, views, "", seen);
    expect(loose).toHaveLength(1);
    expect(loose[0].project).toBe("início");
    expect(loose[0].machine).toBe("mini");
    expect(loose[0].session.id).toBe("f");
    expect(loose[0].view).toBe(views[4]);
    expect(loose[0].index).toBe(4);
    expect(projects.some((p) => p.view.workspace.label === "~")).toBe(false);
  });

  test("projeto sem tarefas, sem busca, continua na lista", () => {
    const { machines, views } = scenario();
    const pier = projectList(machines, views, "", seen).projects.find((p) => p.view.workspace.label === "pier");
    expect(pier?.tasks).toEqual([]);
    expect(pier?.waiting).toBe(false);
  });

  test("q = api-loja: o projeto fica com todas as tarefas", () => {
    const { machines, views } = scenario();
    const { projects, loose } = projectList(machines, views, "api-loja", seen);
    expect(projects.map((p) => p.view.workspace.label)).toEqual(["api-loja"]);
    expect(projects[0].tasks.map((t) => t.session.id)).toEqual(["b", "c"]);
    expect(loose).toEqual([]);
  });

  test("q = lista: só Feira Livre, só com a tarefa que casa", () => {
    const { machines, views } = scenario();
    const { projects, loose } = projectList(machines, views, "lista", seen);
    expect(projects.map((p) => p.view.workspace.label)).toEqual(["Feira Livre"]);
    expect(projects[0].tasks.map((t) => t.session.id)).toEqual(["d"]);
    expect(loose).toEqual([]);
  });

  test("q = mini: os projetos do mini, inteiros (e as tarefas soltas dele)", () => {
    const { machines, views } = scenario();
    const { projects, loose } = projectList(machines, views, "mini", seen);
    expect(projects.map((p) => p.view.workspace.label)).toEqual(["Feira Livre", "zeta"]);
    expect(projects[0].tasks.map((t) => t.session.id)).toEqual(["d", "e"]);
    expect(projects[1].tasks.map((t) => t.session.id)).toEqual(["a"]);
    expect(loose.map((t) => t.session.id)).toEqual(["f"]);
  });

  test("a busca ignora acento e caixa, e casa pelo rótulo do agente", () => {
    const { machines, views } = scenario();
    expect(projectList(machines, views, "PLANILHA DE PRECOS", seen).projects[0].tasks.map((t) => t.session.id)).toEqual(["e"]);
    const byLabel = projectList(machines, views, "codex", seen).projects;
    expect(byLabel.map((p) => p.view.workspace.label)).toEqual(["fotos"]);
  });

  test("busca sem resultado: tudo vazio", () => {
    const { machines, views } = scenario();
    expect(projectList(machines, views, "zzzz", seen)).toEqual({ projects: [], loose: [] });
  });

  test("a tarefa solta casa pelo nome da máquina, por início e pelo título", () => {
    const { machines, views } = scenario();
    expect(projectList(machines, views, "inicio", seen).loose.map((t) => t.session.id)).toEqual(["f"]);
    expect(projectList(machines, views, "conversa", seen).loose.map((t) => t.session.id)).toEqual(["f"]);
    expect(projectList(machines, views, "vps", seen).loose).toEqual([]);
  });

  test("waiting do grupo: true se uma tarefa espera", () => {
    const { machines, views } = scenario();
    const { projects } = projectList(machines, views, "", seen);
    const byLabel = (l: string) => projects.find((p) => p.view.workspace.label === l);
    expect(byLabel("api-loja")?.waiting).toBe(true);
    expect(byLabel("Feira Livre")?.waiting).toBe(false);
    expect(byLabel("zeta")?.waiting).toBe(false);
  });

  test("waiting acompanha as tarefas que sobram depois da busca", () => {
    const { machines, views } = scenario();
    const b = projectList(machines, views, "gateway", seen).projects[0];
    expect(b.tasks.map((t) => t.session.id)).toEqual(["b"]);
    expect(b.waiting).toBe(false);
  });

  test("waitingCount do grupo: quantas tarefas esperam (o número que a linha fechada mostra)", () => {
    const views = [view("w1", "api-loja", "vps", 0, [session("a", { state: "waiting" }), session("b", { state: "waiting" }), session("c")])];
    const g = projectList([machine("vps")], views, "", seen).projects[0];
    expect(g.waitingCount).toBe(2);
    expect(g.waiting).toBe(true);
  });

  test("waitingCount segue a busca: só as tarefas que sobram contam", () => {
    const views = [
      view("w1", "api-loja", "vps", 0, [session("a", { title: "gateway", state: "waiting" }), session("b", { title: "rota", state: "waiting" })]),
    ];
    const g = projectList([machine("vps")], views, "gateway", seen).projects[0];
    expect(g.waitingCount).toBe(1);
  });

  test("waitingCount de projeto sem espera é 0", () => {
    const { machines, views } = scenario();
    const { projects } = projectList(machines, views, "", seen);
    expect(projects.find((p) => p.view.workspace.label === "zeta")?.waitingCount).toBe(0);
    expect(projects.find((p) => p.view.workspace.label === "api-loja")?.waitingCount).toBe(1);
  });

  test("máquina fora de machines vai depois das listadas, na ordem em que aparece", () => {
    const machines = [machine("vps")];
    const views = [
      view("w1", "velho2", "antigo", 0, [session("a")]),
      view("w2", "api-loja", "vps", 0, [session("b")]),
      view("w3", "velho1", "outro", 0, [session("c")]),
      view("w4", "velho3", "antigo", 1, [session("d")]),
    ];
    const { projects } = projectList(machines, views, "", null);
    expect(projects.map((p) => `${p.machine}/${p.view.workspace.label}`)).toEqual([
      "vps/api-loja",
      "antigo/velho2",
      "antigo/velho3",
      "outro/velho1",
    ]);
  });

  test("máquina com erro ainda lista os projetos e as tarefas da vista", () => {
    const { machines, views } = scenario();
    const ryzen = projectList(machines, views, "", seen).projects.find((p) => p.machine === "ryzen");
    expect(ryzen?.tasks.map((t) => t.session.id)).toEqual(["g"]);
  });

  test("campos do TaskItem", () => {
    const { machines, views } = scenario();
    const c = projectList(machines, views, "api-loja", { "w2/c": "2026-11-02T08:00:00Z" }).projects[0].tasks[1];
    expect(c.key).toBe("w2/c");
    expect(c.view).toBe(views[1]);
    expect(c.index).toBe(1);
    expect(c.machine).toBe("vps");
    expect(c.project).toBe("api-loja");
    expect(c.activityMs).toBe(Date.parse("2026-11-02T08:00:00Z"));
    expect(c.waiting).toBe(true);
    expect(c.unread).toBe(true);
    const b = projectList(machines, views, "api-loja", { "w2/b": "2026-11-02T09:00:00Z" }).projects[0].tasks[0];
    expect(b.waiting).toBe(false);
    expect(b.unread).toBe(false);
  });

  test("activityMs é NaN sem medida", () => {
    const { machines, views } = scenario();
    const e = projectList(machines, views, "planilha", seen).projects[0].tasks[0];
    expect(Number.isNaN(e.activityMs)).toBe(true);
  });

  test("não muda as entradas", () => {
    const { machines, views } = scenario();
    const before = JSON.stringify({ machines, views });
    projectList(machines, views, "lista", seen);
    expect(JSON.stringify({ machines, views })).toBe(before);
  });
});

describe("recentList", () => {
  test("ordena por atividade, da mais nova para a mais antiga, e inclui a ~", () => {
    const { views } = scenario();
    expect(recentList(views, "", {}).map((t) => t.session.id)).toEqual(["f", "a", "d", "b", "c", "g", "e"]);
  });

  test("sem atividade vai para o fim, na ordem da lista", () => {
    const views = [
      view("w1", "p", "vps", 0, [session("x"), session("y", { activity: "2026-11-02T01:00:00Z" })]),
      view("w2", "q", "mini", 0, [session("z"), session("t", { activity: "garbage" })]),
    ];
    expect(recentList(views, "", {}).map((t) => t.session.id)).toEqual(["y", "x", "z", "t"]);
  });

  test("atividade igual mantém a ordem da lista", () => {
    const same = "2026-11-02T01:00:00Z";
    const views = [view("w1", "p", "vps", 0, [session("m", { activity: same }), session("n", { activity: same })])];
    expect(recentList(views, "", {}).map((t) => t.session.id)).toEqual(["m", "n"]);
  });

  test("a busca olha título, agente, projeto e máquina", () => {
    const { views } = scenario();
    expect(recentList(views, "gateway", {}).map((t) => t.session.id)).toEqual(["b"]);
    expect(recentList(views, "codex", {}).map((t) => t.session.id)).toEqual(["g"]);
    expect(recentList(views, "feira", {}).map((t) => t.session.id)).toEqual(["d", "e"]);
    expect(recentList(views, "ryzen", {}).map((t) => t.session.id)).toEqual(["g"]);
    expect(recentList(views, "inicio", {}).map((t) => t.session.id)).toEqual(["f"]);
  });

  test("lista vazia", () => {
    expect(recentList([], "", null)).toEqual([]);
  });
});

describe("unreadList", () => {
  test("só esperando e atividade nova, na ordem de recentList", () => {
    const { views } = scenario();
    const seen = {
      "w1/a": "2026-11-02T11:00:00Z", // igual: lida
      "w3/d": "2026-11-02T09:00:00Z", // antes da atividade: não lida
      "w2/b": "2026-11-02T09:00:00Z", // igual: lida
      "w5/f": "2026-11-02T11:30:00Z", // igual: lida
      "w7/g": "2026-11-01T12:00:00Z", // igual: lida
    };
    // c espera (não lida); d tem atividade nova; e sem atividade fica fora.
    expect(unreadList(views, "", seen).map((t) => t.session.id)).toEqual(["d", "c"]);
  });

  test("primeira vez no aparelho (seen nulo): só as que esperam", () => {
    const { views } = scenario();
    expect(unreadList(views, "", null).map((t) => t.session.id)).toEqual(["c"]);
  });

  test("a busca também vale", () => {
    const { views } = scenario();
    expect(unreadList(views, "gateway", {}).map((t) => t.session.id)).toEqual(["b"]);
  });

  test("nada novo: lista vazia", () => {
    expect(unreadList([view("w1", "p", "vps", 0, [session("x")])], "", {})).toEqual([]);
  });
});

describe("modo e seen no storage", () => {
  test("loadMode: padrão machine, valor salvo e valor inválido", () => {
    expect(loadMode(fakeStorage())).toBe("machine");
    expect(loadMode(fakeStorage({ "tilde.menuMode": "project" }))).toBe("project");
    expect(loadMode(fakeStorage({ "tilde.menuMode": "recent" }))).toBe("recent");
    expect(loadMode(fakeStorage({ "tilde.menuMode": "machine" }))).toBe("machine");
    expect(loadMode(fakeStorage({ "tilde.menuMode": "unread" }))).toBe("unread");
    expect(loadMode(fakeStorage({ "tilde.menuMode": "outro" }))).toBe("machine");
  });

  test("saveMode grava em tilde.menuMode e volta pelo loadMode", () => {
    const st = fakeStorage();
    saveMode(st, "unread");
    expect(st.data["tilde.menuMode"]).toBe("unread");
    expect(loadMode(st)).toBe("unread");
  });

  test("storage que lança: padrões, sem estourar", () => {
    expect(loadMode(brokenStorage)).toBe("machine");
    expect(loadSeen(brokenStorage)).toBeNull();
    expect(() => saveMode(brokenStorage, "recent")).not.toThrow();
    expect(() => saveSeen(brokenStorage, { a: "b" })).not.toThrow();
  });

  test("loadSeen: sem chave é null; objeto volta; {} é diferente de null", () => {
    expect(loadSeen(fakeStorage())).toBeNull();
    expect(loadSeen(fakeStorage({ "tilde.seen": "{}" }))).toEqual({});
    expect(loadSeen(fakeStorage({ "tilde.seen": '{"w1/s1":"2026-11-02T11:00:00Z"}' }))).toEqual({ "w1/s1": "2026-11-02T11:00:00Z" });
  });

  test("loadSeen: JSON inválido e formas erradas viram null", () => {
    expect(loadSeen(fakeStorage({ "tilde.seen": "{não é json" }))).toBeNull();
    expect(loadSeen(fakeStorage({ "tilde.seen": "[1,2]" }))).toBeNull();
    expect(loadSeen(fakeStorage({ "tilde.seen": "null" }))).toBeNull();
    expect(loadSeen(fakeStorage({ "tilde.seen": '"texto"' }))).toBeNull();
    expect(loadSeen(fakeStorage({ "tilde.seen": "7" }))).toBeNull();
  });

  test("loadSeen descarta valores que não são texto", () => {
    expect(loadSeen(fakeStorage({ "tilde.seen": '{"a":"2026-11-02T11:00:00Z","b":5,"c":null,"d":{"x":1}}' }))).toEqual({
      a: "2026-11-02T11:00:00Z",
    });
  });

  test("saveSeen grava em tilde.seen e volta pelo loadSeen", () => {
    const st = fakeStorage();
    saveSeen(st, { "w1/s1": "2026-11-02T11:00:00Z" });
    expect(JSON.parse(st.data["tilde.seen"])).toEqual({ "w1/s1": "2026-11-02T11:00:00Z" });
    expect(loadSeen(st)).toEqual({ "w1/s1": "2026-11-02T11:00:00Z" });
  });
});

describe("markSeen e seedSeen", () => {
  test("markSeen devolve cópia com a chave nova e não muda a original", () => {
    const seen = { "w1/a": "2026-11-02T10:00:00Z" };
    const next = markSeen(seen, "w1/b", "2026-11-02T11:00:00Z");
    expect(next).toEqual({ "w1/a": "2026-11-02T10:00:00Z", "w1/b": "2026-11-02T11:00:00Z" });
    expect(seen).toEqual({ "w1/a": "2026-11-02T10:00:00Z" });
    expect(next).not.toBe(seen);
  });

  test("markSeen troca o valor de uma chave que já existe", () => {
    expect(markSeen({ k: "2026-11-02T10:00:00Z" }, "k", "2026-11-02T11:00:00Z")).toEqual({ k: "2026-11-02T11:00:00Z" });
  });

  test("markSeen nunca volta atrás: activity mais antiga (polling atrasado) mantém a vista", () => {
    const seen = { k: "2026-11-02T11:00:00Z" };
    const next = markSeen(seen, "k", "2026-11-02T10:00:00Z");
    expect(next).toEqual({ k: "2026-11-02T11:00:00Z" });
    expect(next).not.toBe(seen);
    // A mesma hora escrita de outro jeito também não troca o texto gravado.
    expect(markSeen(seen, "k", "2026-11-02T08:00:00-03:00")).toEqual({ k: "2026-11-02T11:00:00Z" });
  });

  test("markSeen compara pelo instante, não pelo texto", () => {
    // 09:00-03:00 é 12:00Z: mais tarde que 11:00Z, apesar de o texto ser "menor".
    expect(markSeen({ k: "2026-11-02T11:00:00Z" }, "k", "2026-11-02T09:00:00-03:00")).toEqual({ k: "2026-11-02T09:00:00-03:00" });
  });

  test("markSeen: activity ilegível não apaga a vista; vista ilegível é trocada", () => {
    expect(markSeen({ k: "2026-11-02T11:00:00Z" }, "k", "lixo")).toEqual({ k: "2026-11-02T11:00:00Z" });
    expect(markSeen({ k: "lixo" }, "k", "2026-11-02T11:00:00Z")).toEqual({ k: "2026-11-02T11:00:00Z" });
  });

  test("polling atrasado depois de ver não acende a tarefa", () => {
    const fresh = session("a", { activity: "2026-11-02T11:00:00Z" });
    const stale = session("a", { activity: "2026-11-02T10:00:00Z" });
    const seen = markSeen(markSeen({}, "w1/a", fresh.activity), "w1/a", stale.activity);
    expect(isUnread(fresh, "w1/a", seen)).toBe(false);
  });

  test("depois de markSeen a tarefa deixa de ser não lida", () => {
    const s = session("a", { activity: "2026-11-02T11:00:00Z" });
    expect(isUnread(s, "w1/a", {})).toBe(true);
    expect(isUnread(s, "w1/a", markSeen({}, "w1/a", s.activity))).toBe(false);
  });

  test("seedSeen monta key para activity de toda tarefa com atividade, ~ incluída", () => {
    const { views } = scenario();
    expect(seedSeen(views)).toEqual({
      "w1/a": "2026-11-02T11:00:00Z",
      "w2/b": "2026-11-02T09:00:00Z",
      "w2/c": "2026-11-02T08:00:00Z",
      "w3/d": "2026-11-02T10:00:00Z",
      "w5/f": "2026-11-02T11:30:00Z",
      "w7/g": "2026-11-01T12:00:00Z",
    });
  });

  test("seedSeen deixa tudo lido (salvo as que esperam)", () => {
    const { views } = scenario();
    const seen = seedSeen(views);
    expect(unreadList(views, "", seen).map((t) => t.session.id)).toEqual(["c"]);
  });

  test("seedSeen sem tarefas é objeto vazio", () => {
    expect(seedSeen([])).toEqual({});
    expect(seedSeen([view("w1", "p", "vps", 0)])).toEqual({});
  });
});

describe("agentLabel", () => {
  test("shell padrão (cmd vazio) não mostra agente, nem com rótulo numerado", () => {
    expect(agentLabel(session("a", { label: "shell", cmd: "" }))).toBe("");
    expect(agentLabel(session("b", { label: "shell 2", cmd: "" }))).toBe("");
  });

  test("lançador com comando mostra o rótulo", () => {
    expect(agentLabel(session("a", { label: "claude", cmd: "claude" }))).toBe("claude");
    expect(agentLabel(session("b", { label: "agy 2", cmd: "agy" }))).toBe("agy 2");
  });
});

describe("cutList (mostrar mais)", () => {
  const items = ["a", "b", "c", "d", "e", "f", "g"];

  test("fechado: as SHOW_FIRST primeiras e quantas sobram", () => {
    expect(SHOW_FIRST).toBe(5);
    expect(cutList(items, false)).toEqual({ shown: ["a", "b", "c", "d", "e"], more: 2 });
  });

  test("aberto: todas, sem sobra", () => {
    expect(cutList(items, true)).toEqual({ shown: items, more: 0 });
  });

  test("até SHOW_FIRST: todas, sem sobra, aberto ou não", () => {
    expect(cutList(["a", "b", "c", "d", "e"], false)).toEqual({ shown: ["a", "b", "c", "d", "e"], more: 0 });
    expect(cutList([], false)).toEqual({ shown: [], more: 0 });
  });

  // A tarefa aberta nunca some atrás do "mostrar mais": ela fica à vista, na ordem da lista.
  test("fixada depois do corte: entra depois das primeiras e sai da conta do que sobra", () => {
    expect(cutList(items, false, 5)).toEqual({ shown: ["a", "b", "c", "d", "e", "f"], more: 1 });
    expect(cutList(items, false, 6)).toEqual({ shown: ["a", "b", "c", "d", "e", "g"], more: 1 });
  });

  test("fixada dentro das primeiras, fora da lista ou sem fixar: o corte é o de sempre", () => {
    const cut = { shown: ["a", "b", "c", "d", "e"], more: 2 };
    expect(cutList(items, false, 0)).toEqual(cut);
    expect(cutList(items, false, SHOW_FIRST - 1)).toEqual(cut);
    expect(cutList(items, false, -1)).toEqual(cut);
    expect(cutList(items, false, 7)).toEqual(cut);
  });

  test("fixada na única sobra: tudo à vista e nada escondido", () => {
    expect(cutList(["a", "b", "c", "d", "e", "f"], false, 5)).toEqual({ shown: ["a", "b", "c", "d", "e", "f"], more: 0 });
  });

  test("aberto ignora a fixada", () => {
    expect(cutList(items, true, 6)).toEqual({ shown: items, more: 0 });
  });
});

describe("largura do menu", () => {
  test("limites e passo", () => {
    expect(MENU_W_MIN).toBe(240);
    expect(MENU_W_MAX).toBe(420);
    expect(MENU_W_STEP).toBe(16);
  });

  test("padrão: 320 a partir de 1600 px de tela, 240 abaixo", () => {
    expect(defaultMenuWidth(1599)).toBe(240);
    expect(defaultMenuWidth(1600)).toBe(320);
    expect(defaultMenuWidth(3440)).toBe(320);
    expect(defaultMenuWidth(1024)).toBe(240);
  });

  test("clampMenuWidth prende em 240..420 e arredonda", () => {
    expect(clampMenuWidth(100)).toBe(240);
    expect(clampMenuWidth(500)).toBe(420);
    expect(clampMenuWidth(360.4)).toBe(360);
    expect(clampMenuWidth(Number.NaN)).toBe(240);
  });

  test("loadMenuWidth: sem valor ou ilegível é null; valor fora da faixa é preso", () => {
    expect(loadMenuWidth(fakeStorage())).toBeNull();
    expect(loadMenuWidth(fakeStorage({ "tilde.menuWidth": "lixo" }))).toBeNull();
    expect(loadMenuWidth(fakeStorage({ "tilde.menuWidth": "360" }))).toBe(360);
    expect(loadMenuWidth(fakeStorage({ "tilde.menuWidth": "9999" }))).toBe(420);
    expect(loadMenuWidth(brokenStorage)).toBeNull();
  });

  test("saveMenuWidth grava em tilde.menuWidth já presa, sem estourar com storage quebrado", () => {
    const st = fakeStorage();
    saveMenuWidth(st, 377);
    expect(st.data["tilde.menuWidth"]).toBe("377");
    saveMenuWidth(st, 10);
    expect(st.data["tilde.menuWidth"]).toBe("240");
    expect(() => saveMenuWidth(brokenStorage, 300)).not.toThrow();
  });
});

// "Esperando você" ganha número: na máquina e no projeto fechados e no ☰ do celular. Um ponto sozinho não
// diz se são uma ou nove; o número passa de 99 vira "99+" para caber no círculo.
describe("esperando você: número", () => {
  const items = (waits: boolean[]) => projectList([machine("vps")], [view("w", "p", "vps", 0, waits.map((w, i) => session(`s${i}`, { state: w ? "waiting" : "shell" })))], "", null).projects[0].tasks;

  test("countWaiting conta só as tarefas que esperam", () => {
    expect(countWaiting(items([true, false, true]))).toBe(2);
    expect(countWaiting(items([false, false]))).toBe(0);
    expect(countWaiting([])).toBe(0);
  });

  test("waitBadge: vazio sem espera, o número até 99 e 99+ depois", () => {
    expect(waitBadge(0)).toBe("");
    expect(waitBadge(-3)).toBe("");
    expect(waitBadge(Number.NaN)).toBe("");
    expect(waitBadge(1)).toBe("1");
    expect(waitBadge(9)).toBe("9");
    expect(waitBadge(99)).toBe("99");
    expect(waitBadge(100)).toBe("99+");
  });

  test("waitText: o nome acessível do número, no singular e no plural", () => {
    expect(waitText(1)).toBe("1 tarefa esperando você");
    expect(waitText(2)).toBe("2 tarefas esperando você");
    expect(waitText(0)).toBe("");
  });
});

// Lista do menu sem nenhuma linha. Antes da primeira listagem não se sabe se há projetos: dizer "Nenhum projeto
// ainda." ali era falso (adendo de 08/11). A primeira listagem tem três desfechos: carregando, chegou, falhou. Com
// falha a lista não fica "carregando" para sempre (revisão da Tarefa 13): diz que não carregou, e a faixa de erro
// em cima diz por quê e tenta de novo. Depois de uma listagem que chega, o vazio de cada modo, ou o da busca.
describe("firstListState (o desfecho da primeira listagem)", () => {
  test("chegou uma vez: carregada, mesmo que uma falha venha depois", () => {
    expect(firstListState(true, false)).toBe("loaded");
    expect(firstListState(true, true)).toBe("loaded");
  });

  test("ainda não chegou: carregando; se o primeiro pedido falhou, falhou", () => {
    expect(firstListState(false, false)).toBe("loading");
    expect(firstListState(false, true)).toBe("failed");
  });
});

describe("emptyNote (o aviso da lista vazia)", () => {
  test("antes da primeira listagem: carregando, no texto de cada modo", () => {
    expect(emptyNote("project", "loading", "")).toBe("Carregando projetos…");
    expect(emptyNote("machine", "loading", "")).toBe("Carregando máquinas…");
    expect(emptyNote("recent", "loading", "")).toBe("Carregando tarefas…");
    expect(emptyNote("unread", "loading", "")).toBe("Carregando tarefas…");
  });

  test("carregando vale também com busca digitada (ainda não há o que buscar)", () => {
    expect(emptyNote("project", "loading", "sub")).toBe("Carregando projetos…");
  });

  test("primeira listagem falhou: não carregou (nunca \"Nenhum projeto ainda.\", que seria falso)", () => {
    expect(emptyNote("project", "failed", "")).toBe("Não consegui carregar os projetos.");
    expect(emptyNote("machine", "failed", "")).toBe("Não consegui carregar as máquinas.");
    expect(emptyNote("recent", "failed", "")).toBe("Não consegui carregar as tarefas.");
    expect(emptyNote("unread", "failed", "sub")).toBe("Não consegui carregar as tarefas.");
  });

  test("depois da listagem, sem nada: o vazio de cada modo", () => {
    expect(emptyNote("project", "loaded", "")).toBe("Nenhum projeto ainda.");
    expect(emptyNote("machine", "loaded", "")).toBe("Nenhuma máquina.");
    expect(emptyNote("recent", "loaded", "")).toBe("Nenhuma tarefa");
    expect(emptyNote("unread", "loaded", "")).toBe("Nada novo");
  });

  test("depois da listagem, com busca: nenhum resultado, com o texto buscado sem os espaços das pontas", () => {
    expect(emptyNote("project", "loaded", "  sub2  ")).toBe("Nenhum resultado para “sub2”");
    expect(emptyNote("unread", "loaded", "x")).toBe("Nenhum resultado para “x”");
  });

  test("busca só de espaços não é busca", () => {
    expect(emptyNote("project", "loaded", "   ")).toBe("Nenhum projeto ainda.");
  });
});

// Duas abas do mesmo navegador gravam tilde.seen: quem grava junta com o que a outra gravou, pela regra do
// markSeen (vale o instante mais tarde), em vez de escrever o mapa inteiro por cima.
describe("mergeSeen", () => {
  test("junta as duas; na mesma tarefa vale o instante mais tarde", () => {
    const stored = { a: "2026-11-02T11:00:00Z", b: "2026-11-02T09:00:00Z" };
    const mine = { b: "2026-11-02T10:00:00Z", c: "2026-11-02T08:00:00Z" };
    expect(mergeSeen(stored, mine)).toEqual({ a: "2026-11-02T11:00:00Z", b: "2026-11-02T10:00:00Z", c: "2026-11-02T08:00:00Z" });
  });

  test("a vista mais velha desta aba não apaga a mais nova da outra (a tarefa não volta a não lida)", () => {
    expect(mergeSeen({ k: "2026-11-02T11:00:00Z" }, { k: "2026-11-02T10:00:00Z" })).toEqual({ k: "2026-11-02T11:00:00Z" });
  });

  test("compara pelo instante, não pelo texto", () => {
    expect(mergeSeen({ k: "2026-11-02T11:00:00Z" }, { k: "2026-11-02T09:00:00-03:00" })).toEqual({ k: "2026-11-02T09:00:00-03:00" });
  });

  test("null de um lado: vale o outro; dos dois, null", () => {
    expect(mergeSeen(null, { a: "2026-11-02T11:00:00Z" })).toEqual({ a: "2026-11-02T11:00:00Z" });
    expect(mergeSeen({ a: "2026-11-02T11:00:00Z" }, null)).toEqual({ a: "2026-11-02T11:00:00Z" });
    expect(mergeSeen(null, null)).toBeNull();
  });

  test("não muda as entradas", () => {
    const stored = { a: "2026-11-02T09:00:00Z" };
    const mine = { a: "2026-11-02T10:00:00Z" };
    mergeSeen(stored, mine);
    expect(stored).toEqual({ a: "2026-11-02T09:00:00Z" });
    expect(mine).toEqual({ a: "2026-11-02T10:00:00Z" });
  });
});
