// Mural compartilhado: todo aparelho do motor lê e grava a mesma disposição, e PUT /api/wall grava a lista
// inteira. Uma tela aberta há horas gravaria a lista velha dela por cima do que outro aparelho pôs depois.
// Por isso cada mudança da tela é uma intenção (dados, não a lista pronta): antes de gravar, a tela relê o
// mural e reaplica as intenções sobre o que o motor tem agora. Funções puras, sem DOM; wall.ts faz a rede.
import type { Wall } from "./api";
import type { Tab, ViewLike } from "./state";
import { isFitId } from "./wall-model";
import { compactSlots, dropOnTile, moveSlot, placeNew, pruneSlots, sameSlots, slotKey, trimSlots, type Slot } from "./wall-slots";

export type WallIntent =
  // Tarefa recém-criada: o próximo quadro livre (wall-slots.placeNew).
  | { kind: "place"; tab: Tab }
  // Arrastar ou "Pôr no Mural…" no quadro tile. over: quem a pessoa viu nesse quadro (slotKey), ou null se
  // ele estava vazio na tela dela.
  | { kind: "put"; tab: Tab; tile: number; over: string | null }
  // Arrastar um cartão já no Mural estilo Kanban: desloca os vizinhos (ou ocupa vazio em grade fixa).
  | { kind: "move"; tab: Tab; tile: number }
  // "Tirar do Mural" ou × do quadro: a tarefa sai de onde estiver.
  | { kind: "take"; tab: Tab }
  // Tarefas que acabaram (slotKey), pela listagem desta tela.
  | { kind: "prune"; keys: string[] }
  // Escolha de layout. from: só vale se o motor ainda está nele (trocas automáticas, não da pessoa).
  | { kind: "layout"; id: string; from?: string }
  // Nada a mudar além de arrumar (Ajustar sem buraco).
  | { kind: "settle" };

// O que a regra precisa saber da tela e do motor.
export interface IntentCtx {
  tiles(layoutId: string): number; // quadros desse layout nesta tela
  known(layoutId: string): boolean; // o layout existe no motor
}

// No Ajustar (af e bf) as tarefas ficam em sequência, sem buraco (wall-slots.compactSlots).
function settle(w: Wall): Wall {
  return isFitId(w.layoutId) ? { ...w, slots: compactSlots(w.slots) } : w;
}

function withoutKeys(slots: Slot[], keys: Set<string>): Slot[] {
  return slots.map((s) => (s !== null && keys.has(slotKey(s)) ? null : s));
}

function putSlots(w: Wall, it: { tab: Tab; tile: number; over: string | null }, ctx: IntentCtx): Slot[] {
  // A tarefa já está no quadro pedido: a meta foi cumprida (uma gravação que o motor guardou mas cuja resposta
  // se perdeu volta aqui na nova tentativa). Reaplicar trocaria de novo e desfaria a troca.
  const at = w.slots[it.tile] ?? null;
  if (at !== null && slotKey(at) === slotKey(it.tab)) return w.slots;
  // Quem a pessoa viu no quadro sai, no lugar onde ele está agora no motor.
  if (it.over !== null) {
    const j = w.slots.findIndex((s) => s !== null && slotKey(s) === it.over);
    if (j >= 0) return dropOnTile(w.slots, j, it.tab);
  }
  // Quadro vazio: vale se ainda existe no layout do motor e continua vazio lá. No Ajustar a grade cresce.
  const fit = isFitId(w.layoutId);
  const inGrid = fit || it.tile < ctx.tiles(w.layoutId);
  const empty = it.tile >= w.slots.length || w.slots[it.tile] === null;
  if (inGrid && empty) return dropOnTile(w.slots, it.tile, it.tab);
  // Senão ninguém sai: o próximo quadro livre, ou fica onde já está (sem vaga, fica fora).
  return placeNew(w.slots, ctx.tiles(w.layoutId), fit, it.tab) ?? w.slots;
}

function moveSlots(w: Wall, it: { tab: Tab; tile: number }, ctx: IntentCtx): Slot[] {
  const fit = isFitId(w.layoutId);
  const limit = fit ? Math.max(0, compactSlots(w.slots).length - 1) : Math.max(0, ctx.tiles(w.layoutId) - 1);
  const clamped = Math.max(0, Math.min(it.tile, limit));
  const at = w.slots[clamped] ?? null;
  if (at !== null && slotKey(at) === slotKey(it.tab)) return w.slots;
  const key = slotKey(it.tab);
  const exists = w.slots.some((s) => s !== null && slotKey(s) === key);
  if (exists) return moveSlot(w.slots, clamped, it.tab, fit);
  // Se saiu em outro aparelho, não substitui outro cartão.
  return placeNew(w.slots, ctx.tiles(w.layoutId), fit, it.tab) ?? w.slots;
}

function change(w: Wall, it: WallIntent, ctx: IntentCtx): Wall {
  switch (it.kind) {
    case "place": {
      const next = placeNew(w.slots, ctx.tiles(w.layoutId), isFitId(w.layoutId), it.tab);
      return next ? { ...w, slots: next } : w;
    }
    case "put":
      return { ...w, slots: putSlots(w, it, ctx) };
    case "move":
      return { ...w, slots: moveSlots(w, it, ctx) };
    case "take":
      return { ...w, slots: withoutKeys(w.slots, new Set([slotKey(it.tab)])) };
    case "prune":
      return { ...w, slots: withoutKeys(w.slots, new Set(it.keys)) };
    case "layout":
      if (it.from !== undefined && w.layoutId !== it.from) return w;
      return ctx.known(it.id) ? { ...w, layoutId: it.id } : w;
    case "settle":
      return w;
  }
}

/** A disposição w com a intenção aplicada (e o Ajustar arrumado). w não muda. */
export function applyIntent(w: Wall, it: WallIntent, ctx: IntentCtx): Wall {
  return settle(change(w, it, ctx));
}

/** As intenções em ordem sobre w. Sem intenção, só arruma o Ajustar. */
export function applyIntents(w: Wall, its: readonly WallIntent[], ctx: IntentCtx): Wall {
  return its.reduce((acc, it) => applyIntent(acc, it, ctx), settle(w));
}

/** Mesmo layout e mesmas tarefas nos mesmos quadros (os vazios do fim não contam). */
export function sameWall(a: Wall, b: Wall): boolean {
  return a.layoutId === b.layoutId && sameSlots(trimSlots(a.slots), trimSlots(b.slots));
}

/** Chaves das tarefas nos quadros que a listagem diz que acabaram (wall-slots.pruneSlots). */
export function endedKeys(slots: Slot[], views: ViewLike[]): string[] {
  const pruned = pruneSlots(slots, views);
  return slots.flatMap((s, i) => (s !== null && pruned[i] === null ? [slotKey(s)] : []));
}

/** A poda só usa uma listagem pedida depois que a última leitura do mural chegou (ms de performance.now()): a
 * leitura pode trazer uma tarefa que outro aparelho acabou de criar e que uma listagem mais velha não tem. */
export function pruneReady(listedAt: number, readAt: number): boolean {
  return listedAt > readAt;
}

/** Gravação que falhou com este status: true guarda as intenções para a próxima gravação (sem conexão,
 * token, tempo esgotado, limite, erro do motor); false as descarta (o motor recusou a lista). */
export function keepAfterFailure(status: number): boolean {
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
}
