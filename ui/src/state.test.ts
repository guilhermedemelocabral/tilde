import { describe, expect, test } from "vitest";
import {
  closeTab,
  defaultSidebarOpen,
  externalAlias,
  isExternalTab,
  keepsTab,
  load,
  makeExternalTab,
  moveTab,
  openTab,
  pruneFromViews,
  pruneSets,
  pruneTabs,
  sameState,
  save,
  startOnWall,
  wallAllowed,
  type Tab,
  type UIState,
} from "./state";

// Storage em memória para os testes (ambiente node não tem localStorage).
class MapStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(key: string): string | null {
    return this.m.has(key) ? (this.m.get(key) as string) : null;
  }
  key(index: number): string | null {
    return Array.from(this.m.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.m.delete(key);
  }
  setItem(key: string, value: string): void {
    this.m.set(key, String(value));
  }
}

const t = (wsId: string, sid: string): Tab => ({ wsId, sid });
const base = (tabs: Tab[], active: number): UIState => ({ tabs, active, sidebarOpen: true });

describe("state", () => {
  test("openTab dedupes and focuses", () => {
    let s = base([], -1);
    s = openTab(s, t("w1", "s1"));
    expect(s.tabs).toEqual([t("w1", "s1")]);
    expect(s.active).toBe(0);

    s = openTab(s, t("w1", "s2"));
    s = openTab(s, t("w1", "s1"));
    expect(s.tabs).toHaveLength(2);
    expect(s.active).toBe(0);
  });

  test("closeTab moves active left", () => {
    let s = base([t("w", "a"), t("w", "b"), t("w", "c")], 2);
    s = closeTab(s, 2);
    expect(s.tabs).toHaveLength(2);
    expect(s.active).toBe(1);

    s = closeTab(s, 0);
    expect(s.tabs).toEqual([t("w", "b")]);
    expect(s.active).toBe(0);

    s = closeTab(s, 0);
    expect(s.tabs).toEqual([]);
    expect(s.active).toBe(-1);
  });

  test("moveTab reordena preservando a aba ativa", () => {
    const start = base([t("w", "a"), t("w", "b"), t("w", "c"), t("w", "d")], 1);
    const moveActive = moveTab(start, 1, 3);
    expect(moveActive.tabs.map((x) => x.sid)).toEqual(["a", "c", "d", "b"]);
    expect(moveActive.active).toBe(3);

    const shiftLeft = moveTab(start, 0, 2);
    expect(shiftLeft.tabs.map((x) => x.sid)).toEqual(["b", "c", "a", "d"]);
    expect(shiftLeft.active).toBe(0);

    const shiftRight = moveTab(start, 3, 0);
    expect(shiftRight.tabs.map((x) => x.sid)).toEqual(["d", "a", "b", "c"]);
    expect(shiftRight.active).toBe(2);

    expect(moveTab(start, 1, 1)).toBe(start);
    expect(moveTab(start, -1, 2)).toBe(start);
    expect(moveTab(start, 0, 99)).toBe(start);
  });

  test("load sem wall continua igual; wall true volta", () => {
    const st = new MapStorage();
    st.setItem("pier.ui", JSON.stringify({ tabs: [], active: -1, sidebarOpen: true }));
    expect(load(st).wall).toBeUndefined();

    st.setItem("pier.ui", JSON.stringify({ tabs: [], active: -1, sidebarOpen: true, wall: true }));
    expect(load(st).wall).toBe(true);

    st.setItem(
      "pier.ui",
      JSON.stringify({ tabs: [t("w", "a")], active: 0, sidebarOpen: true, wall: "sim" }),
    );
    const out = load(st);
    expect(out.wall).toBeUndefined();
    expect(out.tabs).toEqual([t("w", "a")]);
  });

  test("load returns defaults on bad JSON", () => {
    const st = new MapStorage();
    st.setItem("pier.ui", "{não é json");
    expect(load(st)).toEqual({ tabs: [], active: -1, sidebarOpen: true });
    expect(load(new MapStorage())).toEqual({ tabs: [], active: -1, sidebarOpen: true });
  });

  test("save then load round-trips", () => {
    const st = new MapStorage();
    const s: UIState = { tabs: [t("w", "x")], active: 0, sidebarOpen: false };
    save(st, s);
    expect(load(st)).toEqual(s);
  });

  test("pruneTabs drops ended sessions", () => {
    const s = base([t("a", "1"), t("b", "2"), t("c", "3")], 1);
    const out = pruneTabs(s, new Set(["a/1", "c/3"]));
    expect(out.tabs).toEqual([t("a", "1"), t("c", "3")]);
    expect(out.active).toBe(1);
    expect(out.sidebarOpen).toBe(true);

    expect(pruneTabs(s, new Set()).tabs).toEqual([]);
    expect(pruneTabs(s, new Set()).active).toBe(-1);
  });

  test("defaultSidebarOpen follows the 600 px breakpoint", () => {
    expect(defaultSidebarOpen(400)).toBe(false);
    expect(defaultSidebarOpen(599)).toBe(false);
    expect(defaultSidebarOpen(600)).toBe(true);
    expect(defaultSidebarOpen(1000)).toBe(true);
  });

  test("load uses the width default only when nothing is saved", () => {
    const st = new MapStorage();
    expect(load(st, defaultSidebarOpen(400)).sidebarOpen).toBe(false);
    expect(load(st, defaultSidebarOpen(1000)).sidebarOpen).toBe(true);

    save(st, { tabs: [], active: -1, sidebarOpen: true });
    expect(load(st, defaultSidebarOpen(400)).sidebarOpen).toBe(true);
  });

  test("offline workspace keeps its tabs", () => {
    const s = base([t("ryzen", "s1"), t("ryzen", "s2")], 1);
    const views = [{ workspace: { id: "ryzen" }, sessions: [], error: "timeout ao conectar" }];
    const out = pruneFromViews(s, views);
    expect(out.tabs).toEqual([t("ryzen", "s1"), t("ryzen", "s2")]);
    expect(out.active).toBe(1);
  });

  test("online workspace drops ended sessions", () => {
    const s = base([t("app", "s1"), t("app", "s2")], 1);
    const views = [
      { workspace: { id: "app" }, sessions: [{ id: "s1", workspaceId: "app" }], error: "" },
    ];
    const out = pruneFromViews(s, views);
    expect(out.tabs).toEqual([t("app", "s1")]);
    expect(out.active).toBe(0);
  });

  test("tabs of a workspace that no longer exists are dropped", () => {
    const s = base([t("gone", "s1"), t("app", "s1")], 0);
    const views = [{ workspace: { id: "app" }, sessions: [{ id: "s1", workspaceId: "app" }], error: "" }];
    expect(pruneFromViews(s, views).tabs).toEqual([t("app", "s1")]);
  });
});

describe("regra de poda compartilhada", () => {
  test("host offline: as sessões dele são mantidas, não podadas", () => {
    const views = [{ workspace: { id: "ryzen" }, sessions: [], error: "timeout ao conectar" }];
    const { alive, keep } = pruneSets(views);
    expect(keepsTab(t("ryzen", "s1"), alive, keep)).toBe(true);
    expect(keepsTab(t("ryzen", "s2"), alive, keep)).toBe(true);
  });

  test("host online: sessão que sumiu é podada", () => {
    const views = [
      { workspace: { id: "app" }, sessions: [{ id: "s1", workspaceId: "app" }], error: "" },
    ];
    const { alive, keep } = pruneSets(views);
    expect(keepsTab(t("app", "s1"), alive, keep)).toBe(true);
    expect(keepsTab(t("app", "gone"), alive, keep)).toBe(false);
  });
});

describe("sameState", () => {
  test("equal when tabs, active and sidebar match", () => {
    const a = base([t("app", "s1"), t("app", "s2")], 1);
    expect(sameState(a, base([t("app", "s1"), t("app", "s2")], 1))).toBe(true);
  });

  test("different when active, sidebar or tabs differ", () => {
    const a = base([t("app", "s1"), t("app", "s2")], 1);
    expect(sameState(a, { ...a, active: 0 })).toBe(false);
    expect(sameState(a, { ...a, sidebarOpen: !a.sidebarOpen })).toBe(false);
    expect(sameState(a, base([t("app", "s1")], 0))).toBe(false);
    expect(sameState(a, base([t("app", "s1"), t("app", "s3")], 1))).toBe(false);
  });

  test("sameState compara wall", () => {
    expect(sameState(base([], -1), { ...base([], -1), wall: true })).toBe(false);
    expect(sameState({ ...base([], -1), wall: false }, base([], -1))).toBe(true);
  });
});

// O Mural vale em toda tela larga, na web e no APK (Fold aberto). Só a largura decide: a chave própria do
// motor (APK ou web) já não entra na conta, e um erro da sondagem dela não deixa o Mural desligado.
describe("wallAllowed", () => {
  test("a partir de 600 px o Mural existe, na web e no Fold aberto", () => {
    expect(wallAllowed(1000)).toBe(true);
    expect(wallAllowed(690)).toBe(true);
    expect(wallAllowed(600)).toBe(true);
  });

  test("abaixo de 600 px não existe (celular, Fold fechado)", () => {
    expect(wallAllowed(599)).toBe(false);
    expect(wallAllowed(412)).toBe(false);
    expect(wallAllowed(360)).toBe(false);
  });

  test("largura que não é número não abre o Mural", () => {
    expect(wallAllowed(Number.NaN)).toBe(false);
    expect(wallAllowed(Number.POSITIVE_INFINITY)).toBe(true);
  });
});

describe("startOnWall", () => {
  test("abre o Mural só sem aba de tarefa, com o Mural permitido e quando há tarefas nele", () => {
    expect(startOnWall(0, true)).toBe(true);
    expect(startOnWall(0, true, true)).toBe(true);
    expect(startOnWall(0, true, false)).toBe(false);
    expect(startOnWall(2, true)).toBe(false);
    expect(startOnWall(1, true)).toBe(false);
    expect(startOnWall(0, false)).toBe(false);
    expect(startOnWall(2, false)).toBe(false);
  });
});

describe("abas externas (tmux fora do Tilde)", () => {
  test("helpers identificam e extraem o alias corretamente", () => {
    const ext = makeExternalTab("vps", "deploy");
    expect(ext).toEqual({ wsId: "ext:vps", sid: "deploy" });
    expect(isExternalTab(ext)).toBe(true);
    expect(externalAlias(ext)).toBe("vps");
    expect(isExternalTab(t("w1", "s1"))).toBe(false);
  });

  test("pruneFromViews preserva externa presente em machines[].external ou máquina offline", () => {
    const s = base([makeExternalTab("vps", "live"), makeExternalTab("vps", "gone"), makeExternalTab("mini", "keep"), makeExternalTab("del", "x")], 0);
    const machines = [
      { alias: "vps", error: "", external: [{ name: "live" }] },
      { alias: "mini", error: "timeout" },
    ];
    const out = pruneFromViews(s, [], machines);
    expect(out.tabs).toEqual([makeExternalTab("vps", "live"), makeExternalTab("mini", "keep")]);
    expect(out.active).toBe(0);
  });

  test("sem machines, pruneFromViews descarta abas externas", () => {
    const s = base([makeExternalTab("vps", "live"), t("w1", "s1")], 0);
    const views = [{ workspace: { id: "w1" }, sessions: [{ id: "s1", workspaceId: "w1" }], error: "" }];
    expect(pruneFromViews(s, views).tabs).toEqual([t("w1", "s1")]);
  });
});
