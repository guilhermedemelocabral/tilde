// Leitura e gravação do Mural com a fila de mudanças desta tela (wall-intent). A tela mostra o que o motor
// tinha na última leitura com a fila por cima; gravar relê o mural, reaplica a fila e só então grava, e
// leituras e gravações vão uma de cada vez. Sem DOM: a rede entra por io (api.getWall e api.putWall em wall.ts,
// falsos nos testes).
import type { Wall, WallDoc } from "./api";
import { applyIntent, applyIntents, keepAfterFailure, sameWall, type IntentCtx, type WallIntent } from "./wall-intent";
import { trimSlots } from "./wall-slots";

export interface WallSyncIO {
  get(): Promise<WallDoc>;
  put(w: Wall): Promise<Wall>; // devolve o que o motor gravou
  now(): number; // relógio de readAt (performance.now em wall.ts, o mesmo da listagem em main.ts)
  status(e: unknown): number; // status HTTP de um erro; 0 sem resposta
}

// moved: o que a tela mostra mudou (o Mural repinta, o menu também).
export type SyncResult =
  | { kind: "idle"; moved: false } // nada na fila: nada foi pedido ao motor
  | { kind: "saved"; moved: boolean }
  | { kind: "read"; moved: boolean }
  | { kind: "failed"; error: unknown; moved: boolean };

export interface WallSync {
  doc(): WallDoc | null; // o documento da última leitura (presets, layouts, mural); null antes dela
  wall(): Wall; // o que a tela mostra
  readAt(): number; // io.now() da última leitura que chegou (wall-intent.pruneReady); 0 antes dela
  pending(): number; // mudanças ainda não gravadas
  change(it: WallIntent): boolean; // vale na tela na hora e entra na fila; false: não muda nada (não entra)
  enqueue(it: WallIntent): void; // entra na fila sem mudar a tela (o Ajustar já arrumado na tela)
  write(): Promise<SyncResult>; // grava a fila sobre uma leitura nova
  read(): Promise<SyncResult>; // lê o motor; a fila fica por cima
}

export function createWallSync(io: WallSyncIO, ctxOf: (d: WallDoc) => IntentCtx): WallSync {
  let doc: WallDoc | null = null;
  let shown: Wall = { layoutId: "a2", slots: [] };
  let queue: WallIntent[] = [];
  let readAt = 0;
  let chain: Promise<unknown> = Promise.resolve();
  // Gravação pedida que ainda não começou: um segundo pedido reaproveita esta (ela leva a fila inteira).
  let queued: Promise<SyncResult> | null = null;

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task);
    chain = run.catch(() => undefined);
    return run;
  }

  // A tela passa a ser d com a fila por cima. true: mudou.
  function rebase(d: WallDoc): boolean {
    doc = d;
    const next = applyIntents(d.wall, queue, ctxOf(d));
    const moved = !sameWall(next, shown);
    shown = next;
    return moved;
  }

  async function writeNow(): Promise<SyncResult> {
    queued = null;
    if (queue.length === 0) return { kind: "idle", moved: false };
    let fresh: WallDoc;
    try {
      fresh = await io.get();
    } catch (error) {
      // Sem leitura nova, nada é gravado: a lista desta tela pode estar velha.
      return { kind: "failed", error, moved: false };
    }
    readAt = io.now();
    const n = queue.length;
    const next = applyIntents(fresh.wall, queue.slice(0, n), ctxOf(fresh));
    let stored = fresh.wall;
    if (!sameWall(next, fresh.wall)) {
      try {
        stored = await io.put({ layoutId: next.layoutId, slots: trimSlots(next.slots) });
      } catch (error) {
        // O motor recusou a lista: a mudança sai. Sem resposta: fica para a próxima gravação.
        if (!keepAfterFailure(io.status(error))) queue = queue.slice(n);
        return { kind: "failed", error, moved: rebase(fresh) };
      }
    }
    queue = queue.slice(n);
    return { kind: "saved", moved: rebase({ ...fresh, wall: stored }) };
  }

  async function readNow(): Promise<SyncResult> {
    let d: WallDoc;
    try {
      d = await io.get();
    } catch (error) {
      return { kind: "failed", error, moved: false };
    }
    readAt = io.now();
    return { kind: "read", moved: rebase(d) };
  }

  return {
    doc: () => doc,
    wall: () => shown,
    readAt: () => readAt,
    pending: () => queue.length,
    change(it) {
      if (doc === null) return false;
      const next = applyIntent(shown, it, ctxOf(doc));
      if (sameWall(next, shown)) return false;
      shown = next;
      queue.push(it);
      return true;
    },
    enqueue(it) {
      // Arrumar duas vezes é o mesmo que uma: sem isso, cada volta à página sem conexão somaria outra.
      if (it.kind === "settle" && queue.some((q) => q.kind === "settle")) return;
      queue.push(it);
    },
    write() {
      if (queued === null) queued = serial(writeNow);
      return queued;
    },
    read: () => serial(readNow),
  };
}
