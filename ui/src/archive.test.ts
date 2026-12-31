// A cola do arquivar adiado (archive.ts): guarda de duplicado, o caminho de erro que devolve a linha ao menu,
// o Desfazer, o despejo ao sair da página e o cancelamento pelo Encerrar…. As regras da fila (defer-queue) têm
// os testes delas; aqui entra o que o arquivar faz em volta, com a fila, o pedido e o aviso trocados por falsos.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Session, WorkspaceView } from "./api";
import { createArchive } from "./archive";
import type { Toast, ToastOpts } from "./toast";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const session = (id: string, title = "tarefa"): Session => ({ id, title, label: "claude" }) as Session;
const view = (id: string, sessions: Session[]): WorkspaceView =>
  ({ workspace: { id, label: "app", alias: "vps" }, sessions, archived: [], error: "" }) as unknown as WorkspaceView;

interface Shown {
  text: string;
  opts: ToastOpts;
  closed: boolean;
}

function setup(request: (wsId: string, sid: string, keepalive: boolean) => Promise<unknown> = async () => undefined) {
  const shown: Shown[] = [];
  const calls: { wsId: string; sid: string; keepalive: boolean }[] = [];
  const changes = vi.fn();
  const refresh = vi.fn();
  const arch = createArchive({
    request: (wsId, sid, keepalive) => {
      calls.push({ wsId, sid, keepalive });
      return request(wsId, sid, keepalive);
    },
    toast: (text, opts = {}): Toast => {
      const t: Shown = { text, opts, closed: false };
      shown.push(t);
      return {
        close() {
          t.closed = true;
        },
      };
    },
  });
  return { arch, shown, calls, changes, refresh, a: { refresh } };
}

describe("archiveTask", () => {
  test("a linha some do menu na hora, o pedido só sai depois da janela e o aviso tem Desfazer", async () => {
    const t = setup();
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1", "Revisar PR"), t.a);
    expect([...t.arch.hiddenTasks()]).toEqual(["w1/s1"]);
    expect(t.calls).toEqual([]);
    expect(t.shown).toHaveLength(1);
    expect(t.shown[0].text).toBe("Arquivada: Revisar PR · vps");
    expect(t.shown[0].opts.action?.label).toBe("Desfazer");
    await vi.advanceTimersByTimeAsync(4999);
    expect(t.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.calls).toEqual([{ wsId: "w1", sid: "s1", keepalive: false }]);
    expect(t.shown[0].closed).toBe(true);
    expect(t.refresh).toHaveBeenCalledTimes(1);
    // Enviado, mas a lista ainda traz a tarefa: a linha continua escondida (não pisca de volta).
    expect([...t.arch.hiddenTasks()]).toEqual(["w1/s1"]);
  });

  test("Desfazer cancela: nada é enviado e a linha volta", async () => {
    const t = setup();
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    await vi.advanceTimersByTimeAsync(3000);
    t.shown[0].opts.action?.run();
    expect([...t.arch.hiddenTasks()]).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.calls).toEqual([]);
    expect(t.refresh).not.toHaveBeenCalled();
  });

  test("duplicado na janela: um aviso e um pedido só", async () => {
    const t = setup();
    const v = view("w1", [session("s1")]);
    t.arch.archiveTask(v, session("s1"), t.a);
    t.arch.archiveTask(v, session("s1"), t.a);
    expect(t.shown).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.calls).toHaveLength(1);
  });

  test("duplicado depois de enviado (a lista ainda traz a tarefa): não agenda de novo", async () => {
    const t = setup();
    const v = view("w1", [session("s1")]);
    t.arch.archiveTask(v, session("s1"), t.a);
    await vi.advanceTimersByTimeAsync(5000);
    t.arch.archiveTask(v, session("s1"), t.a);
    expect(t.shown).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.calls).toHaveLength(1);
  });

  test("o pedido falhou: a linha volta ao menu, o erro aparece como alerta e a lista é recarregada", async () => {
    const t = setup(async () => {
      throw new Error("máquina fora do ar");
    });
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1", "Revisar PR"), t.a);
    await vi.advanceTimersByTimeAsync(5000);
    expect([...t.arch.hiddenTasks()]).toEqual([]);
    const err = t.shown.find((x) => x.opts.alert === true);
    expect(err?.text).toBe("Não arquivei Revisar PR: máquina fora do ar");
    expect(t.refresh).toHaveBeenCalledTimes(1);
    // E dá para tentar de novo: a guarda de duplicado soltou a chave.
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1", "Revisar PR"), t.a);
    expect(t.arch.hiddenTasks().has("w1/s1")).toBe(true);
  });

  test("o despejo (página escondida ou fechada) manda já, com keepalive", async () => {
    const t = setup();
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    t.arch.flush();
    expect(t.calls).toEqual([{ wsId: "w1", sid: "s1", keepalive: true }]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.calls).toHaveLength(1);
  });
});

describe("cancelArchive (o Encerrar… de uma tarefa com arquivamento pendente)", () => {
  test("cancela o pendente, fecha o aviso e solta a linha; nada é enviado depois", async () => {
    const t = setup();
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    expect(t.arch.cancelArchive("w1", "s1")).toBe(true);
    expect(t.shown[0].closed).toBe(true);
    expect(t.arch.hiddenTasks().size).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.calls).toEqual([]);
  });

  test("sem pendente (ou já enviado) devolve false e não mexe em nada", async () => {
    const t = setup();
    expect(t.arch.cancelArchive("w1", "s1")).toBe(false);
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.arch.cancelArchive("w1", "s1")).toBe(false);
    expect(t.calls).toHaveLength(1);
  });
});

describe("settleArchive", () => {
  test("solta a linha quando a lista já não traz a tarefa", async () => {
    const t = setup();
    const s1 = session("s1");
    t.arch.archiveTask(view("w1", [s1, session("s2")]), s1, t.a);
    await vi.advanceTimersByTimeAsync(5000);
    t.arch.settleArchive([view("w1", [s1, session("s2")])]);
    expect(t.arch.hiddenTasks().has("w1/s1")).toBe(true);
    t.arch.settleArchive([view("w1", [session("s2")])]);
    expect(t.arch.hiddenTasks().size).toBe(0);
  });
});

describe("wire", () => {
  function env() {
    const handlers: Record<string, () => void> = {};
    return {
      handlers,
      win: { addEventListener: (type: string, fn: () => void) => void (handlers[type] = fn) },
      doc: { visibilityState: "visible", addEventListener: (type: string, fn: () => void) => void (handlers[type] = fn) },
    };
  }

  test("pagehide despeja a fila", () => {
    const t = setup();
    const e = env();
    t.arch.wire(() => undefined, e);
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    e.handlers.pagehide();
    expect(t.calls).toEqual([{ wsId: "w1", sid: "s1", keepalive: true }]);
  });

  test("a página escondida despeja; a que volta a ficar visível não", () => {
    const t = setup();
    const e = env();
    t.arch.wire(() => undefined, e);
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    e.doc.visibilityState = "visible";
    e.handlers.visibilitychange();
    expect(t.calls).toEqual([]);
    e.doc.visibilityState = "hidden";
    e.handlers.visibilitychange();
    expect(t.calls).toHaveLength(1);
  });

  test("o repintar da tela é chamado quando a fila muda", () => {
    const t = setup();
    const e = env();
    const repaint = vi.fn();
    t.arch.wire(repaint, e);
    t.arch.archiveTask(view("w1", [session("s1")]), session("s1"), t.a);
    expect(repaint).toHaveBeenCalled();
  });
});
