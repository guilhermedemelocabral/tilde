import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createPoller, pollDelay } from "./poll";

// Documento falso: só o que o poller usa (visibilidade e o evento visibilitychange).
function fakeDoc() {
  const listeners = new Set<() => void>();
  return {
    visibilityState: "visible" as string,
    addEventListener(_type: "visibilitychange", fn: () => void) {
      listeners.add(fn);
    },
    removeEventListener(_type: "visibilitychange", fn: () => void) {
      listeners.delete(fn);
    },
    setVisibility(v: string) {
      this.visibilityState = v;
      for (const fn of [...listeners]) fn();
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe("createPoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("loads at once when visible, then every 2 s", async () => {
    const doc = fakeDoc();
    const load = vi.fn(async () => {});
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(load).toHaveBeenCalledTimes(3);
    p.stop();
  });

  test("does not load while hidden", async () => {
    const doc = fakeDoc();
    doc.visibilityState = "hidden";
    const load = vi.fn(async () => {});
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    await vi.advanceTimersByTimeAsync(10000);
    expect(load).not.toHaveBeenCalled();
    p.stop();
  });

  test("hiding stops the timer; showing again loads immediately", async () => {
    const doc = fakeDoc();
    const load = vi.fn(async () => {});
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    doc.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(6000);
    expect(load).toHaveBeenCalledTimes(1);
    doc.setVisibility("visible");
    expect(load).toHaveBeenCalledTimes(2);
    p.stop();
  });

  test("never overlaps: a tick is skipped while a load is pending", async () => {
    const doc = fakeDoc();
    const gate = deferred();
    const load = vi.fn(() => gate.promise);
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    await vi.advanceTimersByTimeAsync(6000);
    expect(load).toHaveBeenCalledTimes(1);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(2000);
    expect(load).toHaveBeenCalledTimes(2);
    p.stop();
  });

  test("now() during a pending load queues exactly one follow-up", async () => {
    const doc = fakeDoc();
    const gate = deferred();
    const load = vi.fn(() => gate.promise);
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    p.now();
    p.now();
    expect(load).toHaveBeenCalledTimes(1);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);
    p.stop();
  });

  test("stop() ends polling and removes the listener", async () => {
    const doc = fakeDoc();
    const load = vi.fn(async () => {});
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    p.stop();
    expect(doc.listenerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

// Depois de um erro a lista não é pedida de novo a cada 2 s: a espera dobra até um teto (spec §6.7).
describe("pollDelay", () => {
  test("sem erro vale o intervalo; depois de 1, 2, 3 e 4 erros: 2, 4, 8 e 16 s", () => {
    expect(pollDelay(2000, 0)).toBe(2000);
    expect([1, 2, 3, 4].map((n) => pollDelay(2000, n))).toEqual([2000, 4000, 8000, 16000]);
  });

  test("o teto é 30 s, por mais erros que haja", () => {
    expect(pollDelay(2000, 5)).toBe(30000);
    expect(pollDelay(2000, 12)).toBe(30000);
    expect(pollDelay(2000, 5000)).toBe(30000);
  });

  test("o teto é de quem chama, o intervalo também", () => {
    expect(pollDelay(1000, 3, 5000)).toBe(4000);
    expect(pollDelay(1000, 4, 5000)).toBe(5000);
  });

  test("contagem inválida (negativa ou NaN) vale como sem erro", () => {
    expect(pollDelay(2000, -1)).toBe(2000);
    expect(pollDelay(2000, Number.NaN)).toBe(2000);
  });
});

describe("createPoller: recuo depois de erro", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // O load falha as primeiras `fails` vezes e depois acerta; `at` guarda o instante de cada chamada.
  function flaky(fails: number) {
    const at: number[] = [];
    let n = 0;
    const load = vi.fn(async () => {
      at.push(Date.now());
      if (n++ < fails) throw new Error("sem rede");
    });
    return { load, at };
  }

  test("os pedidos depois de 1, 2, 3 e 4 erros chegam 2, 4, 8 e 16 s depois, e o teto é 30 s", async () => {
    const doc = fakeDoc();
    const { load, at } = flaky(99);
    const p = createPoller(load, { intervalMs: 2000, doc });
    const t0 = Date.now();
    p.start();
    await vi.advanceTimersByTimeAsync(200_000);
    p.stop();
    const gaps = at.slice(1).map((t, i) => t - at[i]);
    expect(at[0]).toBe(t0);
    expect(gaps.slice(0, 6)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  test("um acerto volta a 2 s", async () => {
    const doc = fakeDoc();
    const { load, at } = flaky(3);
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    await vi.advanceTimersByTimeAsync(40_000);
    p.stop();
    const gaps = at.slice(1).map((t, i) => t - at[i]);
    // 3 erros (2, 4, 8 s), o acerto na quarta chamada e dali em diante 2 s.
    expect(gaps.slice(0, 6)).toEqual([2000, 4000, 8000, 2000, 2000, 2000]);
  });

  test("now() pedido pela tela não espera o recuo, e o acerto dele zera a espera", async () => {
    const doc = fakeDoc();
    const { load, at } = flaky(2);
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start(); // erro 1 (t=0), próximo em 2 s
    await vi.advanceTimersByTimeAsync(2000); // erro 2, próximo em 4 s
    expect(load).toHaveBeenCalledTimes(2);
    p.now(); // acerta já, sem esperar os 4 s
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(load).toHaveBeenCalledTimes(4);
    expect(at[3] - at[2]).toBe(2000);
    p.stop();
  });

  test("voltar à página pede já, mesmo no meio de uma espera longa, e não deixa dois temporizadores", async () => {
    const doc = fakeDoc();
    const { load } = flaky(99);
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    await vi.advanceTimersByTimeAsync(2000 + 4000); // 3 chamadas, a próxima daqui a 8 s
    expect(load).toHaveBeenCalledTimes(3);
    doc.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(3);
    doc.setVisibility("visible");
    expect(load).toHaveBeenCalledTimes(4);
    p.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  test("um load que lança na hora (fora de promessa) conta como erro e não derruba o poller", async () => {
    const doc = fakeDoc();
    let n = 0;
    const load = vi.fn((): Promise<void> => {
      n++;
      throw new Error("falhou antes de devolver a promessa");
    });
    const p = createPoller(load, { intervalMs: 2000, doc });
    p.start();
    await vi.advanceTimersByTimeAsync(2000 + 4000);
    expect(n).toBe(3);
    p.stop();
  });

  test("intervalMs pode ser uma função dinâmica (ex.: 15s com 0 máquinas, 2s com >=1)", async () => {
    const doc = fakeDoc();
    let interval = 15_000;
    const load = vi.fn(async () => {});
    const p = createPoller(load, { intervalMs: () => interval, doc });
    p.start();
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    interval = 2000;
    p.now();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(load).toHaveBeenCalledTimes(4);
    p.stop();
  });
});
