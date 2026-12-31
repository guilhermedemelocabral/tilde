import { describe, expect, test } from "vitest";
import { activeTabKey, archivedCount, asIconState, emptyStateText, Generation, hideTasks, revealScroll, sessionTitle, tabInfo, tabsKey, taskCounts, terminalLabel, tabsOverflow, withMachine } from "./view";
import type { WorkspaceView } from "./api";

function ws(id: string, label: string, sessions: WorkspaceView["sessions"] = [], archived: WorkspaceView["archived"] = [], error = "", alias = "a"): WorkspaceView {
  return { workspace: { id, label, alias, dir: "/x", order: 0 }, sessions, archived, error };
}

function ses(id: string, workspaceId: string, label: string, state: string, archived = false) {
  return { id, workspaceId, label, cmd: "claude", order: 0, archived, state: state as WorkspaceView["sessions"][number]["state"], cols: 120, rows: 40, created: "", title: "", titleManual: false, activity: "" };
}

describe("sessionTitle", () => {
  test("usa o título quando há um", () => {
    const v = ws("w1", "Ryzen");
    expect(sessionTitle(v, { ...ses("s1", "w1", "claude", "working"), title: "Corrigir login" })).toBe("Corrigir login");
  });

  test("sem título cai em pasta · rótulo", () => {
    const v = ws("w1", "Ryzen");
    expect(sessionTitle(v, ses("s1", "w1", "claude", "working"))).toBe("Ryzen · claude");
  });
});

describe("archivedCount", () => {
  test("sums archived sessions across workspaces", () => {
    const views = [
      ws("w1", "Ryzen", [], [ses("a", "w1", "x", "", true), ses("b", "w1", "y", "", true)]),
      ws("w2", "Mini", [], [ses("c", "w2", "z", "", true)]),
      ws("w3", "Vazio"),
    ];
    expect(archivedCount(views)).toBe(3);
    expect(archivedCount([])).toBe(0);
  });
});

describe("asIconState", () => {
  test("keeps the five visible states and maps anything else to offline", () => {
    expect(asIconState("working")).toBe("working");
    expect(asIconState("interrupted")).toBe("interrupted");
    expect(asIconState("")).toBe("offline");
    expect(asIconState("bogus")).toBe("offline");
  });
});

describe("tabInfo", () => {
  const views = [
    ws("w1", "Ryzen", [ses("s1", "w1", "claude", "waiting")], [], "", "ryzen"),
    ws("w2", "Mini", [], [], "sem conexão com o motor", "mini"),
  ];

  test("uses workspace label, session label and live state", () => {
    expect(tabInfo(views, { wsId: "w1", sid: "s1" })).toEqual({ title: "Ryzen · claude", state: "waiting", machine: "ryzen" });
  });

  test("aba mostra o título da sessão quando há um", () => {
    const titled = [ws("w1", "Ryzen", [{ ...ses("s1", "w1", "claude", "waiting"), title: "Corrigir login" }], [], "", "vps")];
    expect(tabInfo(titled, { wsId: "w1", sid: "s1" })).toEqual({ title: "Corrigir login", state: "waiting", machine: "vps" });
  });

  test("devolve o alias da máquina da tarefa", () => {
    const two = [ws("w1", "app", [ses("s1", "w1", "claude", "shell")], [], "", "vps"), ws("w2", "app", [ses("s2", "w2", "claude", "shell")], [], "", "mini")];
    expect(tabInfo(two, { wsId: "w1", sid: "s1" }).machine).toBe("vps");
    expect(tabInfo(two, { wsId: "w2", sid: "s2" }).machine).toBe("mini");
  });

  test("offline workspace keeps its tab with the offline icon and its machine", () => {
    expect(tabInfo(views, { wsId: "w2", sid: "s9" })).toEqual({ title: "Mini · tarefa", state: "offline", machine: "mini" });
  });

  test("unknown workspace falls back to a neutral title and no machine", () => {
    expect(tabInfo(views, { wsId: "zz", sid: "s1" })).toEqual({ title: "Tarefa indisponível", state: "offline", machine: "" });
  });
});

describe("withMachine", () => {
  test("junta título e máquina com ponto médio", () => {
    expect(withMachine("Corrigir login", "vps")).toBe("Corrigir login · vps");
  });
  test("sem máquina devolve só o título", () => {
    expect(withMachine("Corrigir login", "")).toBe("Corrigir login");
  });
});

describe("taskCounts", () => {
  test("conta tarefas vivas e as máquinas que têm alguma", () => {
    const views = [
      ws("w1", "a", [ses("s1", "w1", "claude", "shell"), ses("s2", "w1", "claude", "working")], [], "", "vps"),
      ws("w2", "b", [ses("s3", "w2", "claude", "waiting")], [], "", "vps"),
      ws("w3", "c", [ses("s4", "w3", "claude", "shell")], [], "", "mini"),
      ws("w4", "d", [], [ses("x", "w4", "claude", "", true)], "", "ryzen"),
    ];
    expect(taskCounts(views)).toEqual({ tasks: 4, machines: 2 });
  });
  test("sem tarefas dá zero e zero", () => {
    expect(taskCounts([])).toEqual({ tasks: 0, machines: 0 });
    expect(taskCounts([ws("w1", "a", [], [], "", "vps")])).toEqual({ tasks: 0, machines: 0 });
  });
});

describe("emptyStateText", () => {
  test("com tarefas diz quantas e onde, e manda escolher no menu", () => {
    expect(emptyStateText(9, 3)).toEqual({ title: "Nenhuma tarefa aberta", body: "9 tarefas em 3 máquinas. Escolha uma no menu." });
  });
  test("singular para uma tarefa e uma máquina", () => {
    expect(emptyStateText(1, 1).body).toBe("1 tarefa em 1 máquina. Escolha uma no menu.");
    expect(emptyStateText(2, 1).body).toBe("2 tarefas em 1 máquina. Escolha uma no menu.");
    expect(emptyStateText(1, 2).body).toBe("1 tarefa em 2 máquinas. Escolha uma no menu.");
  });
  test("sem tarefas convida a começar uma", () => {
    expect(emptyStateText(0, 0)).toEqual({ title: "Nenhuma tarefa aberta", body: "Toque em + para começar uma tarefa num projeto." });
    expect(emptyStateText(0, 3).body).toBe("Toque em + para começar uma tarefa num projeto.");
    expect(emptyStateText(0, 0, false)).toEqual({
      title: "Nenhuma máquina cadastrada",
      body: "Adicione uma máquina SSH ou importe do ~/.ssh/config para começar.",
    });
  });
});

describe("Generation", () => {
  test("a load started before a bump is no longer current", () => {
    const g = new Generation();
    const mark = g.mark();
    expect(g.isCurrent(mark)).toBe(true);
    g.bump();
    expect(g.isCurrent(mark)).toBe(false);
    expect(g.isCurrent(g.mark())).toBe(true);
  });
});

describe("tabsKey", () => {
  const views = [ws("w1", "Ryzen", [ses("s1", "w1", "claude", "working")])];
  const s = (tabs: { wsId: string; sid: string }[], active: number) => ({ tabs, active, sidebarOpen: true });

  test("mostra shell para aba tmux externa online e offline quando a máquina falhou", () => {
    const extTab = { wsId: "ext:ryzen", sid: "treino" };
    expect(tabInfo(views, extTab, [{ alias: "ryzen", error: "" }])).toEqual({
      title: "treino",
      state: "shell",
      machine: "ryzen",
    });
    expect(tabInfo(views, extTab, [{ alias: "ryzen", error: "fora" }])).toEqual({
      title: "treino",
      state: "offline",
      machine: "ryzen",
    });
  });

  test("same tabs, active and states give the same key", () => {
    expect(tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), views)).toBe(tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), views));
  });

  test("changes with active tab, state or title", () => {
    const base = tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), views);
    expect(tabsKey(s([{ wsId: "w1", sid: "s1" }], -1), views)).not.toBe(base);
    const waiting = [ws("w1", "Ryzen", [ses("s1", "w1", "claude", "waiting")])];
    expect(tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), waiting)).not.toBe(base);
    const renamed = [ws("w1", "Mini", [ses("s1", "w1", "claude", "working")])];
    expect(tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), renamed)).not.toBe(base);
  });

  test("muda com a máquina da tarefa", () => {
    const onVps = [ws("w1", "Ryzen", [ses("s1", "w1", "claude", "working")], [], "", "vps")];
    const onMini = [ws("w1", "Ryzen", [ses("s1", "w1", "claude", "working")], [], "", "mini")];
    expect(tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), onVps)).not.toBe(tabsKey(s([{ wsId: "w1", sid: "s1" }], 0), onMini));
  });
});

describe("tabsKey com a aba Mural", () => {
  test("tabsKey muda com a aba Mural", () => {
    const s = { tabs: [], active: -1, sidebarOpen: true };
    const keys = [tabsKey(s, [], null), tabsKey(s, [], false), tabsKey(s, [], true)];
    expect(new Set(keys).size).toBe(3);
    expect(tabsKey(s, [])).toBe(keys[0]);
  });
});

describe("activeTabKey", () => {
  const views = [ws("w1", "Ryzen", [ses("s1", "w1", "claude", "working"), ses("s2", "w1", "claude", "shell")])];
  const st = (active: number) => ({ tabs: [{ wsId: "w1", sid: "s1" }, { wsId: "w1", sid: "s2" }], active, sidebarOpen: true });

  test("muda quando troca a aba ativa e quando o Mural entra ou sai", () => {
    const keys = [activeTabKey(st(0), views, false), activeTabKey(st(1), views, false), activeTabKey(st(1), views, true)];
    expect(new Set(keys).size).toBe(3);
  });

  test("não muda com o título ou o estado das abas", () => {
    const renamed = [ws("w1", "Outro", [ses("s1", "w1", "claude", "waiting"), ses("s2", "w1", "claude", "shell")], [], "", "mini")];
    expect(activeTabKey(st(0), renamed, false)).toBe(activeTabKey(st(0), views, false));
  });

  test("muda quando a lista chega, porque os títulos novos mudam a largura das abas", () => {
    expect(activeTabKey(st(0), [], false)).not.toBe(activeTabKey(st(0), views, false));
  });

  test("sem aba nem Mural a chave é vazia", () => {
    expect(activeTabKey({ tabs: [], active: -1, sidebarOpen: true }, views, false)).toBe("");
  });
});

// A faixa de abas rola sem scrollIntoView: ele leva o ponto de partida do Tab para a aba ativa, e o primeiro
// Tab depois de carregar pularia o link "Ir para o conteúdo" e o ☰.
describe("revealScroll", () => {
  test("item já à vista: a faixa não anda", () => {
    expect(revealScroll(100, 400, 150, 300)).toBe(100);
    expect(revealScroll(0, 400, 0, 400)).toBe(0); // encosta nas duas bordas
  });

  test("item cortado à esquerda: a borda esquerda dele vira a da faixa", () => {
    expect(revealScroll(100, 400, 60, 180)).toBe(60);
  });

  test("item cortado ou fora à direita: a borda direita dele vira a da faixa (anda o mínimo)", () => {
    expect(revealScroll(0, 400, 350, 480)).toBe(80);
    expect(revealScroll(0, 400, 900, 1000)).toBe(600);
  });

  test("item mais largo que a faixa: mostra o começo dele", () => {
    expect(revealScroll(0, 300, 500, 900)).toBe(500);
  });

  test("nunca devolve rolagem negativa", () => {
    expect(revealScroll(50, 400, -20, 40)).toBe(0);
  });
});

describe("hideTasks", () => {
  const views = [
    ws("w1", "Ryzen", [ses("a", "w1", "claude", "working"), ses("b", "w1", "shell", "shell")]),
    ws("w2", "Mini", [ses("c", "w2", "claude", "waiting")]),
  ];

  test("tira da lista as tarefas escondidas, na pasta delas", () => {
    const out = hideTasks(views, new Set(["w1/a", "w2/c"]));
    expect(out[0].sessions.map((s) => s.id)).toEqual(["b"]);
    expect(out[1].sessions).toEqual([]);
    expect(out.map((v) => v.workspace.id)).toEqual(["w1", "w2"]);
  });

  test("nada escondido: a mesma lista, sem copiar", () => {
    expect(hideTasks(views, new Set())).toBe(views);
  });

  test("pasta sem tarefa escondida continua o mesmo objeto", () => {
    const out = hideTasks(views, new Set(["w1/a"]));
    expect(out[1]).toBe(views[1]);
  });

  test("chave que não existe não muda nada", () => {
    const out = hideTasks(views, new Set(["w9/z"]));
    expect(out.map((v) => v.sessions.length)).toEqual([2, 1]);
  });

  test("não muda a entrada", () => {
    hideTasks(views, new Set(["w1/a"]));
    expect(views[0].sessions).toHaveLength(2);
  });
});

// O leitor de tela anunciava "Terminal input", em inglês e igual em todo terminal. O nome do campo do xterm
// passa a dizer qual tarefa é (achado C-P2-4).
describe("terminalLabel", () => {
  test("Terminal: título, em português", () => {
    expect(terminalLabel("Corrigir login")).toBe("Terminal: Corrigir login");
  });

  test("sem título legível, só Terminal", () => {
    expect(terminalLabel("")).toBe("Terminal");
    expect(terminalLabel("   ")).toBe("Terminal");
  });
});

// A faixa de abas esfuma as bordas só quando algo está fora da vista; a folga de 4 px poupa o esfumado de uma
// faixa que quase cabe (arredondamento do navegador).
describe("tabsOverflow", () => {
  test("cabe: sem esfumado", () => {
    expect(tabsOverflow(800, 800)).toBe(false);
    expect(tabsOverflow(400, 800)).toBe(false);
  });

  test("passa pouco (até 4 px): ainda sem esfumado", () => {
    expect(tabsOverflow(804, 800)).toBe(false);
  });

  test("passa de verdade: esfumado", () => {
    expect(tabsOverflow(805, 800)).toBe(true);
    expect(tabsOverflow(1600, 360)).toBe(true);
  });

  test("a janela encolhe e a mesma faixa passa a rolar", () => {
    const content = 900;
    expect(tabsOverflow(content, 1000)).toBe(false);
    expect(tabsOverflow(content, 600)).toBe(true);
  });
});
