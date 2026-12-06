import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDeferredQueue, stillHidden } from "./defer-queue";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("fila adiada", () => {
  test("agendar não roda na hora; roda quando a janela passa, uma vez só", () => {
    const q = createDeferredQueue({ delayMs: 5000 });
    const run = vi.fn();
    expect(q.schedule("a", run)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(q.has("a")).toBe(true);
    vi.advanceTimersByTime(4999);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("timer");
    expect(q.has("a")).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  test("cancelar antes da janela: nunca roda", () => {
    const q = createDeferredQueue({ delayMs: 5000 });
    const run = vi.fn();
    q.schedule("a", run);
    vi.advanceTimersByTime(3000);
    expect(q.cancel("a")).toBe(true);
    expect(q.has("a")).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(run).not.toHaveBeenCalled();
  });

  test("cancelar o que não está na fila, ou já rodou, devolve false", () => {
    const q = createDeferredQueue({ delayMs: 100 });
    expect(q.cancel("x")).toBe(false);
    q.schedule("a", () => undefined);
    vi.advanceTimersByTime(100);
    expect(q.cancel("a")).toBe(false);
  });

  test("despejar roda tudo na hora, com o motivo flush, e esvazia a fila", () => {
    const q = createDeferredQueue({ delayMs: 5000 });
    const a = vi.fn();
    const b = vi.fn();
    q.schedule("a", a);
    q.schedule("b", b);
    expect(q.flush()).toBe(2);
    expect(a).toHaveBeenCalledWith("flush");
    expect(b).toHaveBeenCalledWith("flush");
    expect(q.keys()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  test("despejar a fila vazia não faz nada", () => {
    expect(createDeferredQueue().flush()).toBe(0);
  });

  test("a mesma chave não entra duas vezes: o primeiro pedido vale, o prazo dele não muda", () => {
    const q = createDeferredQueue({ delayMs: 1000 });
    const first = vi.fn();
    const second = vi.fn();
    expect(q.schedule("a", first)).toBe(true);
    vi.advanceTimersByTime(600);
    expect(q.schedule("a", second)).toBe(false);
    vi.advanceTimersByTime(400);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  test("depois de cancelar, a chave pode ser agendada de novo", () => {
    const q = createDeferredQueue({ delayMs: 1000 });
    q.schedule("a", () => undefined);
    q.cancel("a");
    const again = vi.fn();
    expect(q.schedule("a", again)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(again).toHaveBeenCalledTimes(1);
  });

  test("cada pedido tem o prazo dele; o prazo próprio vale sobre o padrão", () => {
    const q = createDeferredQueue({ delayMs: 5000 });
    const slow = vi.fn();
    const quick = vi.fn();
    q.schedule("slow", slow);
    q.schedule("quick", quick, 1000);
    vi.advanceTimersByTime(1000);
    expect(quick).toHaveBeenCalledTimes(1);
    expect(slow).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4000);
    expect(slow).toHaveBeenCalledTimes(1);
  });

  test("keys mostra o que espera, na ordem em que entrou", () => {
    const q = createDeferredQueue({ delayMs: 5000 });
    q.schedule("b", () => undefined);
    q.schedule("a", () => undefined);
    expect(q.keys()).toEqual(["b", "a"]);
    q.cancel("b");
    expect(q.keys()).toEqual(["a"]);
  });

  test("onChange avisa a cada mudança da fila e já com a fila nova", () => {
    const seen: string[][] = [];
    const q = createDeferredQueue({ delayMs: 100, onChange: () => seen.push(q.keys()) });
    q.schedule("a", () => undefined);
    q.schedule("b", () => undefined);
    q.cancel("a");
    vi.advanceTimersByTime(100);
    expect(seen).toEqual([["a"], ["a", "b"], ["b"], []]);
  });

  test("onChange não avisa quando nada mudou", () => {
    const onChange = vi.fn();
    const q = createDeferredQueue({ delayMs: 100, onChange });
    q.cancel("nada");
    q.flush();
    q.schedule("a", () => undefined);
    q.schedule("a", () => undefined);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test("a tarefa já saiu da fila quando o pedido roda", () => {
    const q = createDeferredQueue({ delayMs: 100 });
    let during: boolean | null = null;
    q.schedule("a", () => {
      during = q.has("a");
    });
    vi.advanceTimersByTime(100);
    expect(during).toBe(false);
  });

  test("um pedido que falha não impede os outros no despejo", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const q = createDeferredQueue({ delayMs: 5000 });
    const ok = vi.fn();
    q.schedule("bad", () => {
      throw new Error("boom");
    });
    q.schedule("rejects", () => Promise.reject(new Error("depois")));
    q.schedule("ok", ok);
    expect(q.flush()).toBe(3);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(q.keys()).toEqual([]);
    spy.mockRestore();
  });

  // O erro é de quem agendou, mas a fila não o engole em silêncio: vai para o console, com a chave do pedido.
  test("o erro de um pedido (síncrono ou de promessa) vai para o console, não some", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const q = createDeferredQueue({ delayMs: 5000 });
    const boom = new Error("boom");
    const later = new Error("depois");
    q.schedule("bad", () => {
      throw boom;
    });
    q.schedule("rejects", () => Promise.reject(later));
    q.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("bad"), boom);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("rejects"), later);
    spy.mockRestore();
  });

  test("os temporizadores podem ser trocados (testes e ambientes sem setTimeout global)", () => {
    const handles: { fn: () => void; ms: number }[] = [];
    const cleared: unknown[] = [];
    const q = createDeferredQueue({
      delayMs: 7,
      timers: { set: (fn, ms) => (handles.push({ fn, ms }), handles.length - 1), clear: (h) => cleared.push(h) },
    });
    const run = vi.fn();
    q.schedule("a", run);
    expect(handles[0].ms).toBe(7);
    q.cancel("a");
    expect(cleared).toEqual([0]);
    handles[0].fn(); // um temporizador que dispara depois de cancelado não roda o pedido
    expect(run).not.toHaveBeenCalled();
  });
});

describe("stillHidden", () => {
  const views = [
    { workspace: { id: "w1" }, sessions: [{ id: "a" }, { id: "b" }] },
    { workspace: { id: "w2" }, sessions: [{ id: "c" }] },
  ];

  test("o que o motor ainda lista continua escondido", () => {
    const sent = new Map([["w1/a", 1000]]);
    expect([...stillHidden(sent, views, 2000).keys()]).toEqual(["w1/a"]);
  });

  test("o que sumiu da lista (o arquivar chegou) deixa de ser escondido", () => {
    const sent = new Map([["w1/a", 1000], ["w9/z", 1000]]);
    expect([...stillHidden(sent, views, 2000).keys()]).toEqual(["w1/a"]);
  });

  test("passado o teto de tempo, volta a aparecer mesmo listado", () => {
    const sent = new Map([["w1/a", 1000], ["w2/c", 14_000]]);
    expect([...stillHidden(sent, views, 16_500, 15_000).keys()]).toEqual(["w2/c"]);
  });

  test("lista ainda vazia (não chegou): não decide nada, só vale o tempo", () => {
    const sent = new Map([["w1/a", 1000]]);
    expect([...stillHidden(sent, [], 2000).keys()]).toEqual(["w1/a"]);
    expect([...stillHidden(sent, [], 20_000).keys()]).toEqual([]);
  });

  test("não muda a entrada", () => {
    const sent = new Map([["w9/z", 1000]]);
    stillHidden(sent, views, 2000);
    expect([...sent.keys()]).toEqual(["w9/z"]);
  });
});
