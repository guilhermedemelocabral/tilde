import { describe, expect, test } from "vitest";
import type { Wall, WallDoc } from "./api";
import type { IntentCtx } from "./wall-intent";
import { createWallSync, type WallSyncIO } from "./wall-sync";

const A = { wsId: "w1", sid: "a" },
  B = { wsId: "w1", sid: "b" },
  C = { wsId: "w2", sid: "c" },
  D = { wsId: "w2", sid: "d" },
  E = { wsId: "w3", sid: "e" };

const TILES: Record<string, number> = { a1: 4, a2: 6, af: 4 };
const ctxOf = (): IntentCtx => ({ tiles: (id) => TILES[id] ?? 0, known: (id) => id in TILES });

function docOf(w: Wall): WallDoc {
  return { presets: [], layouts: [], wall: { layoutId: w.layoutId, slots: [...w.slots] } };
}

class ApiLikeError extends Error {
  constructor(readonly status: number) {
    super(`status ${status}`);
  }
}

// Motor falso: guarda a disposição, conta os pedidos e pode falhar ou segurar cada um.
function fakeMotor(start: Wall) {
  const log: string[] = [];
  let stored: Wall = { layoutId: start.layoutId, slots: [...start.slots] };
  let inFlight = 0;
  let maxInFlight = 0;
  const failGet: unknown[] = [];
  const failPut: unknown[] = [];
  const failPutStored: unknown[] = []; // o motor grava a lista e a resposta se perde
  const holds: (() => void)[] = [];
  let holding = false;
  const gate = async (): Promise<void> => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    if (holding) await new Promise<void>((r) => holds.push(r));
    else await Promise.resolve();
  };
  let clock = 1000;
  const io: WallSyncIO = {
    async get() {
      await gate();
      inFlight--;
      log.push("get");
      if (failGet.length > 0) throw failGet.shift();
      return docOf(stored);
    },
    async put(w) {
      await gate();
      inFlight--;
      log.push(`put ${JSON.stringify(w.slots.map((s) => (s === null ? "-" : s.sid)))}`);
      if (failPut.length > 0) throw failPut.shift();
      stored = { layoutId: w.layoutId, slots: [...w.slots] };
      if (failPutStored.length > 0) throw failPutStored.shift();
      return stored;
    },
    now: () => ++clock,
    status: (e) => (e instanceof ApiLikeError ? e.status : 0),
  };
  return {
    io,
    log,
    stored: () => stored,
    setStored: (w: Wall) => (stored = w),
    maxInFlight: () => maxInFlight,
    failGet: (e: unknown) => failGet.push(e),
    failPut: (e: unknown) => failPut.push(e),
    failPutAfterStore: (e: unknown) => failPutStored.push(e),
    hold: (on: boolean) => (holding = on),
    // Solta só os pedidos segurados agora; o que eles pedirem em seguida fica segurado (se hold seguir ligado).
    step: async () => {
      await new Promise((r) => setTimeout(r, 0)); // o que já foi pedido chega à porta
      for (const r of holds.splice(0)) r();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const sids = (w: Wall) => w.slots.map((s) => (s === null ? "-" : s.sid));

describe("o caso da revisão final, ponta a ponta", () => {
  test("a tela das 09:00 cria E às 11:00: o motor fica com C, D e E", async () => {
    const m = fakeMotor({ layoutId: "af", slots: [A, B] });
    const s = createWallSync(m.io, ctxOf);
    await s.read(); // 09:00
    m.setStored({ layoutId: "af", slots: [A, B, C, D] }); // 10:00, outro aparelho
    expect(s.change({ kind: "place", tab: E })).toBe(true); // 11:00
    expect(sids(s.wall())).toEqual(["a", "b", "e"]); // na tela, na hora
    const r = await s.write();
    expect(r.kind).toBe("saved");
    expect(m.log).toEqual(["get", "get", 'put ["a","b","c","d","e"]']);
    expect(sids(m.stored())).toEqual(["a", "b", "c", "d", "e"]);
    expect(sids(s.wall())).toEqual(["a", "b", "c", "d", "e"]);
    expect(r.moved).toBe(true);
  });
});

describe("gravação", () => {
  test("sem leitura não há gravação: a mudança fica na tela e na fila, e a próxima gravação a leva", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    s.change({ kind: "put", tab: B, tile: 1, over: null });
    m.failGet(new ApiLikeError(0));
    const r = await s.write();
    expect(r.kind).toBe("failed");
    expect(m.log).toEqual(["get", "get"]); // nenhum put
    expect(sids(s.wall())).toEqual(["a", "b"]);
    expect(s.pending()).toBe(1);
    const again = await s.write();
    expect(again.kind).toBe("saved");
    expect(m.log.at(-1)).toBe('put ["a","b"]');
    expect(s.pending()).toBe(0);
  });

  test("o motor recusou a lista (400): a mudança sai e a tela volta ao que o motor tem", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    s.change({ kind: "put", tab: B, tile: 1, over: null });
    m.failPut(new ApiLikeError(400));
    const r = await s.write();
    expect(r.kind).toBe("failed");
    expect(s.pending()).toBe(0);
    expect(sids(s.wall())).toEqual(["a"]);
    expect(r.moved).toBe(true);
  });

  test("a gravação caiu sem resposta: a mudança continua na fila e na tela", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    s.change({ kind: "put", tab: B, tile: 1, over: null });
    m.failPut(new ApiLikeError(0));
    await s.write();
    expect(s.pending()).toBe(1);
    expect(sids(s.wall())).toEqual(["a", "b"]);
  });

  test("o motor gravou a troca mas a resposta se perdeu: a nova tentativa não a desfaz", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [E, A, C] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    // E arrastado para o quadro 2, onde estava C: na tela, [C, A, E].
    expect(s.change({ kind: "put", tab: E, tile: 2, over: "w2/c" })).toBe(true);
    expect(sids(s.wall())).toEqual(["c", "a", "e"]);
    m.failPutAfterStore(new ApiLikeError(0));
    const first = await s.write();
    expect(first.kind).toBe("failed");
    expect(sids(m.stored())).toEqual(["c", "a", "e"]); // o motor guardou
    expect(s.pending()).toBe(1); // sem resposta: a intenção fica
    const retry = await s.write();
    expect(retry.kind).toBe("saved");
    expect(sids(m.stored())).toEqual(["c", "a", "e"]); // a troca segue valendo no motor
    expect(sids(s.wall())).toEqual(["c", "a", "e"]);
    expect(m.log.filter((l) => l.startsWith("put"))).toEqual(['put ["c","a","e"]']); // um put só: a tentativa não pediu outro
    expect(s.pending()).toBe(0);
  });

  test("mudança que não muda nada no motor: sem put", async () => {
    const m = fakeMotor({ layoutId: "a1", slots: [A, B] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    s.change({ kind: "place", tab: E }); // na tela: [A,B,E]
    m.setStored({ layoutId: "a1", slots: [A, B, C, D] }); // no motor, a grade de 4 encheu
    const r = await s.write();
    expect(r.kind).toBe("saved");
    expect(m.log).toEqual(["get", "get"]);
    expect(sids(s.wall())).toEqual(["a", "b", "c", "d"]);
  });

  test("nada na fila: write não pede nada ao motor", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    expect((await s.write()).kind).toBe("idle");
    expect(m.log).toEqual(["get"]);
  });

  test("duas ações rápidas: uma gravação por vez; a segunda espera a primeira e relê", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    m.hold(true);
    s.change({ kind: "put", tab: B, tile: 1, over: null });
    const first = s.write();
    await m.step(); // o get da primeira chega; o put dela fica segurado
    expect(m.log).toEqual(["get", "get"]);
    s.change({ kind: "put", tab: C, tile: 2, over: null });
    const second = s.write();
    await m.step(); // o put da primeira chega; só então a segunda relê (get segurado)
    expect(m.log).toEqual(["get", "get", 'put ["a","b"]']);
    m.hold(false);
    await m.step();
    await Promise.all([first, second]);
    expect(m.maxInFlight()).toBe(1);
    expect(m.log).toEqual(["get", "get", 'put ["a","b"]', "get", 'put ["a","b","c"]']);
    expect(sids(m.stored())).toEqual(["a", "b", "c"]);
  });

  test("write pedida duas vezes antes de começar: uma gravação só", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    s.change({ kind: "take", tab: A });
    const a = s.write();
    const b = s.write();
    expect(a).toBe(b);
    await a;
    expect(m.log).toEqual(["get", "get", "put []"]);
  });
});

describe("leitura", () => {
  test("a fila que ainda não gravou fica por cima do que o motor tem", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    m.failGet(new ApiLikeError(0));
    s.change({ kind: "put", tab: B, tile: 1, over: null });
    await s.write(); // falhou: B segue na fila
    m.setStored({ layoutId: "a2", slots: [A, null, D] }); // outro aparelho pôs D
    const r = await s.read();
    expect(r.kind).toBe("read");
    expect(sids(s.wall())).toEqual(["a", "b", "d"]);
  });

  test("read pedida com uma gravação em andamento espera a gravação: uma coisa por vez", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    m.hold(true);
    s.change({ kind: "put", tab: B, tile: 1, over: null });
    const writing = s.write();
    await m.step(); // o get da gravação chega; o put dela fica segurado
    expect(m.log).toEqual(["get", "get"]);
    const reading = s.read();
    await new Promise((r) => setTimeout(r, 0)); // a leitura não chega ao motor com o put em andamento
    expect(m.log).toEqual(["get", "get"]);
    expect(m.maxInFlight()).toBe(1);
    await m.step(); // o put chega; só então a leitura pede (get segurado)
    expect(m.log).toEqual(["get", "get", 'put ["a","b"]']);
    m.hold(false);
    await m.step();
    const [w, r] = await Promise.all([writing, reading]);
    expect(m.log).toEqual(["get", "get", 'put ["a","b"]', "get"]);
    expect(m.maxInFlight()).toBe(1);
    expect(w.kind).toBe("saved");
    expect(r.kind).toBe("read");
    expect(r.moved).toBe(false); // a leitura já vê o que a gravação deixou
    expect(sids(s.wall())).toEqual(["a", "b"]);
  });

  test("leitura que não mudou nada: moved false", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    expect((await s.read()).moved).toBe(true);
    expect((await s.read()).moved).toBe(false);
  });

  test("falha de leitura: a tela fica como estava", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    m.failGet(new ApiLikeError(502));
    const r = await s.read();
    expect(r.kind).toBe("failed");
    expect(sids(s.wall())).toEqual(["a"]);
  });

  test("readAt é a hora em que a última leitura chegou, também a de antes de gravar", async () => {
    const m = fakeMotor({ layoutId: "a2", slots: [A] });
    const s = createWallSync(m.io, ctxOf);
    expect(s.readAt()).toBe(0);
    await s.read();
    const first = s.readAt();
    expect(first).toBeGreaterThan(0);
    s.change({ kind: "take", tab: A });
    await s.write();
    expect(s.readAt()).toBeGreaterThan(first);
  });

  test("antes da primeira leitura nenhuma mudança vale", () => {
    const s = createWallSync(fakeMotor({ layoutId: "a2", slots: [] }).io, ctxOf);
    expect(s.change({ kind: "place", tab: A })).toBe(false);
    expect(s.doc()).toBeNull();
  });

  test("enqueue: grava sem mudar a tela (Ajustar salvo com buraco)", async () => {
    const m = fakeMotor({ layoutId: "af", slots: [A, null, C] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    expect(sids(s.wall())).toEqual(["a", "c"]);
    s.enqueue({ kind: "settle" });
    await s.write();
    expect(m.log.at(-1)).toBe('put ["a","c"]');
  });

  test("enqueue de arrumação repetida (várias voltas à página sem conexão): uma só na fila", async () => {
    const m = fakeMotor({ layoutId: "af", slots: [A, null, C] });
    const s = createWallSync(m.io, ctxOf);
    await s.read();
    s.enqueue({ kind: "settle" });
    s.enqueue({ kind: "settle" });
    expect(s.pending()).toBe(1);
  });
});
