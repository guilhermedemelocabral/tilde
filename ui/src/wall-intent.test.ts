import { describe, expect, test } from "vitest";
import { applyIntent, applyIntents, endedKeys, keepAfterFailure, pruneReady, sameWall, type IntentCtx } from "./wall-intent";

const A = { wsId: "w1", sid: "a" },
  B = { wsId: "w1", sid: "b" },
  C = { wsId: "w2", sid: "c" },
  D = { wsId: "w2", sid: "d" },
  E = { wsId: "w3", sid: "e" };

// Quadros de cada layout nesta tela: a2 com 6 (3 colunas × 2 linhas), a1 com 4. O af cresce com as tarefas.
const TILES: Record<string, number> = { a1: 4, a2: 6, af: 4, bf: 4, mine: 9 };
const ctx: IntentCtx = {
  tiles: (id) => TILES[id] ?? 0,
  known: (id) => id in TILES,
};

describe("o caso da revisão final: 09:00, 10:00, 11:00", () => {
  // 09:00 o notebook lê [A,B]. 10:00 o ultrawide grava [A,B,C,D]. 11:00 o notebook, ainda com [A,B], cria E.
  test("Ajustar: E entra depois de D, no que o motor tem agora", () => {
    const fresh = { layoutId: "af", slots: [A, B, C, D] };
    expect(applyIntent(fresh, { kind: "place", tab: E }, ctx)).toEqual({ layoutId: "af", slots: [A, B, C, D, E] });
  });

  test("grade fixa com vaga: E no primeiro quadro livre do motor, nunca no lugar de C", () => {
    const fresh = { layoutId: "a2", slots: [A, B, C, D] };
    expect(applyIntent(fresh, { kind: "place", tab: E }, ctx).slots).toEqual([A, B, C, D, E]);
  });

  test("grade fixa cheia no motor: E fica só na aba, e ninguém sai do Mural", () => {
    const fresh = { layoutId: "a1", slots: [A, B, C, D] };
    expect(applyIntent(fresh, { kind: "place", tab: E }, ctx).slots).toEqual([A, B, C, D]);
  });

  test("a poda do ultrawide, que ainda não viu E, tira só a tarefa que acabou", () => {
    const fresh = { layoutId: "af", slots: [A, B, C, D, E] };
    expect(applyIntent(fresh, { kind: "prune", keys: ["w1/b"] }, ctx).slots).toEqual([A, C, D, E]);
  });
});

describe("place", () => {
  test("tarefa que outro aparelho já pôs no Mural fica onde está", () => {
    const fresh = { layoutId: "a2", slots: [A, E, B] };
    expect(applyIntent(fresh, { kind: "place", tab: E }, ctx).slots).toEqual([A, E, B]);
  });
});

describe("put", () => {
  test("quem estava no quadro que a pessoa viu sai, mesmo que no motor ele tenha mudado de quadro", () => {
    // Na tela: C no quadro 2. No motor, outro aparelho trocou: C está no quadro 0.
    const fresh = { layoutId: "a2", slots: [C, A, B] };
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 2, over: "w2/c" }, ctx).slots).toEqual([E, A, B]);
  });

  test("a tarefa já está em outro quadro no motor: troca com quem a pessoa viu", () => {
    const fresh = { layoutId: "a2", slots: [E, A, C] };
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 2, over: "w2/c" }, ctx).slots).toEqual([C, A, E]);
  });

  test("quadro vazio na tela e ainda vazio no motor: entra nele", () => {
    const fresh = { layoutId: "a2", slots: [A, null, B] };
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 1, over: null }, ctx).slots).toEqual([A, E, B]);
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 4, over: null }, ctx).slots).toEqual([A, null, B, null, E]);
  });

  test("quadro vazio na tela, mas outro aparelho o ocupou: ninguém sai, a tarefa vai para o primeiro livre", () => {
    const fresh = { layoutId: "a2", slots: [A, D, B] };
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 1, over: null }, ctx).slots).toEqual([A, D, B, E]);
  });

  test("o quadro não existe mais no motor (outro layout, menor): primeiro livre", () => {
    // A tela tinha o layout salvo de 9 quadros e soltou E no quadro 7; o motor agora está no a1, de 4.
    expect(applyIntent({ layoutId: "a1", slots: [A, null, C] }, { kind: "put", tab: E, tile: 7, over: null }, ctx).slots).toEqual([A, E, C]);
    // Sem vaga: ninguém sai.
    expect(applyIntent({ layoutId: "a1", slots: [A, B, C, D] }, { kind: "put", tab: E, tile: 7, over: null }, ctx).slots).toEqual([A, B, C, D]);
  });

  test("quem a pessoa viu saiu do Mural no motor e o quadro dela está vazio lá: entra nele", () => {
    const fresh = { layoutId: "a2", slots: [A, null, B] };
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 1, over: "w2/c" }, ctx).slots).toEqual([A, E, B]);
  });

  test("Ajustar: o quadro depois do último vira o fim da fila do motor", () => {
    const fresh = { layoutId: "af", slots: [A, B, C, D] };
    expect(applyIntent(fresh, { kind: "put", tab: E, tile: 2, over: null }, ctx).slots).toEqual([A, B, C, D, E]);
  });

  test("o motor já tem a tarefa no quadro pedido: meta cumprida, nada muda (reaplicar não desfaz a troca)", () => {
    // A pessoa arrastou E para o quadro 2, onde estava C. O motor gravou [C, A, E] mas a resposta se perdeu;
    // a nova tentativa relê [C, A, E] e reaplica a mesma intenção: não pode trocar de volta.
    const committed = { layoutId: "a2", slots: [C, A, E] };
    const it = { kind: "put", tab: E, tile: 2, over: "w2/c" } as const;
    expect(applyIntent(committed, it, ctx).slots).toEqual([C, A, E]);
    // Sem quem estava lá antes (quadro vazio na tela), também fica.
    expect(applyIntent({ layoutId: "a2", slots: [A, E] }, { kind: "put", tab: E, tile: 1, over: null }, ctx).slots).toEqual([A, E]);
    // No Ajustar também.
    expect(applyIntent({ layoutId: "af", slots: [A, B, E] }, { kind: "put", tab: E, tile: 2, over: null }, ctx).slots).toEqual([A, B, E]);
  });

  test("reaplicar duas vezes dá o mesmo que uma", () => {
    const it = { kind: "put", tab: E, tile: 2, over: "w2/c" } as const;
    const once = applyIntent({ layoutId: "a2", slots: [E, A, C] }, it, ctx);
    expect(once.slots).toEqual([C, A, E]);
    expect(applyIntent(once, it, ctx).slots).toEqual([C, A, E]);
  });
});

describe("move (Kanban)", () => {
  test("Ajustar: desloca vizinhos, é idempotente e protege tarefa que saiu do Mural", () => {
    const af = { layoutId: "af", slots: [A, B, C] };
    expect(applyIntent(af, { kind: "move", tab: A, tile: 2 }, ctx).slots).toEqual([B, C, A]);
    const moved = applyIntent(af, { kind: "move", tab: C, tile: 0 }, ctx);
    expect(moved.slots).toEqual([C, A, B]);
    expect(applyIntent(moved, { kind: "move", tab: C, tile: 0 }, ctx).slots).toEqual([C, A, B]);
    // Fora do Mural no motor: entra no fim sem substituir outro cartão.
    expect(applyIntent(af, { kind: "move", tab: E, tile: 0 }, ctx).slots).toEqual([A, B, C, E]);
    // Índice acima do último ocupado trava no fim.
    expect(applyIntent(af, { kind: "move", tab: A, tile: 5 }, ctx).slots).toEqual([B, C, A]);
  });

  test("grade fixa: move para célula vazia e desloca sobre ocupada", () => {
    const fixed = { layoutId: "a2", slots: [A, null, B, null] };
    expect(applyIntent(fixed, { kind: "move", tab: A, tile: 3 }, ctx).slots).toEqual([null, null, B, A]);
    expect(applyIntent(fixed, { kind: "move", tab: A, tile: 2 }, ctx).slots).toEqual([null, B, A, null]);
  });
});

describe("take", () => {
  test("tira a tarefa de onde ela estiver no motor", () => {
    expect(applyIntent({ layoutId: "a2", slots: [C, A, B] }, { kind: "take", tab: A }, ctx).slots).toEqual([C, null, B]);
  });

  test("tarefa que já não está no motor: nada muda", () => {
    const fresh = { layoutId: "a2", slots: [C, B] };
    expect(applyIntent(fresh, { kind: "take", tab: A }, ctx)).toEqual(fresh);
  });

  test("no Ajustar o buraco fecha", () => {
    expect(applyIntent({ layoutId: "af", slots: [A, B, C] }, { kind: "take", tab: B }, ctx).slots).toEqual([A, C]);
  });
});

describe("prune", () => {
  test("não tira tarefa que está no motor e não está na lista de acabadas", () => {
    // E foi posta por outro aparelho: esta tela ainda não a viu na listagem, mas ela está viva.
    const fresh = { layoutId: "a2", slots: [A, E, B] };
    expect(applyIntent(fresh, { kind: "prune", keys: ["w1/b"] }, ctx).slots).toEqual([A, E, null]);
  });

  test("acabada que o motor já tirou: nada muda", () => {
    const fresh = { layoutId: "a2", slots: [A, E] };
    expect(applyIntent(fresh, { kind: "prune", keys: ["w1/b"] }, ctx)).toEqual(fresh);
  });
});

describe("layout", () => {
  test("a escolha da pessoa vale sobre o que o motor tem", () => {
    expect(applyIntent({ layoutId: "a1", slots: [A] }, { kind: "layout", id: "a2" }, ctx).layoutId).toBe("a2");
  });

  test("passar ao Ajustar fecha os buracos", () => {
    expect(applyIntent({ layoutId: "a2", slots: [A, null, C] }, { kind: "layout", id: "af" }, ctx)).toEqual({ layoutId: "af", slots: [A, C] });
  });

  test("from: só troca se o motor ainda está no layout de onde a troca partiu", () => {
    const fresh = { layoutId: "a3", slots: [A] };
    expect(applyIntent(fresh, { kind: "layout", id: "af", from: "a2" }, { ...ctx, known: () => true })).toEqual(fresh);
    expect(applyIntent({ layoutId: "a2", slots: [A] }, { kind: "layout", id: "af", from: "a2" }, ctx).layoutId).toBe("af");
  });

  test("layout que o motor não conhece mais (apagado em outro aparelho): nada muda", () => {
    const fresh = { layoutId: "a2", slots: [A] };
    expect(applyIntent(fresh, { kind: "layout", id: "gone" }, ctx)).toEqual(fresh);
  });
});

describe("applyIntents", () => {
  test("aplica em ordem, e sem intenção só arruma o Ajustar", () => {
    expect(applyIntents({ layoutId: "af", slots: [A, null, C] }, [], ctx).slots).toEqual([A, C]);
    const out = applyIntents(
      { layoutId: "a2", slots: [A, B, C, D] },
      [
        { kind: "prune", keys: ["w1/b"] },
        { kind: "place", tab: E },
      ],
      ctx,
    );
    expect(out.slots).toEqual([A, E, C, D]);
  });

  test("não muda a entrada", () => {
    const fresh = { layoutId: "af", slots: [A, null, C] };
    applyIntents(fresh, [{ kind: "take", tab: A }], ctx);
    expect(fresh).toEqual({ layoutId: "af", slots: [A, null, C] });
  });
});

describe("sameWall", () => {
  test("compara layout e quadros, sem os vazios do fim", () => {
    expect(sameWall({ layoutId: "a2", slots: [A, null] }, { layoutId: "a2", slots: [A] })).toBe(true);
    expect(sameWall({ layoutId: "a2", slots: [A] }, { layoutId: "a3", slots: [A] })).toBe(false);
    expect(sameWall({ layoutId: "a2", slots: [A, B] }, { layoutId: "a2", slots: [B, A] })).toBe(false);
  });
});

describe("endedKeys", () => {
  const views = [
    { workspace: { id: "w1" }, sessions: [{ id: "a", workspaceId: "w1" }], error: "" },
    { workspace: { id: "w2" }, sessions: [], error: "sem conexão: timeout" },
  ];

  test("só as tarefas que a listagem diz que acabaram; máquina fora do ar não conta", () => {
    expect(endedKeys([A, B, null, C, E], views)).toEqual(["w1/b", "w3/e"]);
  });

  test("lista ainda vazia: nada acabou", () => {
    expect(endedKeys([A, B], [])).toEqual([]);
  });
});

describe("pruneReady", () => {
  // A poda espera uma listagem pedida depois que a última leitura do mural chegou: a leitura pode trazer uma
  // tarefa que outro aparelho criou e que a listagem mais velha ainda não tem.
  test("listagem pedida depois da leitura: pode podar", () => {
    expect(pruneReady(2000, 1500)).toBe(true);
  });

  test("listagem pedida antes (ou no mesmo instante): espera a próxima", () => {
    expect(pruneReady(1000, 1500)).toBe(false);
    expect(pruneReady(1500, 1500)).toBe(false);
  });
});

describe("keepAfterFailure", () => {
  test("sem conexão, token, tempo esgotado, limite e erro do motor: a mudança fica para a próxima gravação", () => {
    for (const s of [0, 401, 408, 429, 500, 502, 503]) expect(keepAfterFailure(s)).toBe(true);
  });

  test("o motor recusou a lista (400, 404, 409): a mudança sai, a tela volta ao que o motor tem", () => {
    for (const s of [400, 404, 409, 422]) expect(keepAfterFailure(s)).toBe(false);
  });
});
