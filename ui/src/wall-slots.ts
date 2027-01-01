// Disposição dos quadros do mural: quem está em cada posição. Funções puras; nunca mutam a entrada.
import { keepsTab, pruneSets, type Tab, type ViewLike } from "./state";

export type Slot = Tab | null;

// Quadros ao vivo: cada um custa um WebSocket, um xterm e uma conexão SSH dedicada no motor.
export const WALL_LIVE_MAX = 16;
// Teto de posições guardadas na disposição (o maior layout tem 64 quadros).
export const WALL_MAX_SLOTS = 64;

export function slotKey(t: Tab): string {
  return `${t.wsId}/${t.sid}`;
}

function validTile(tile: number): boolean {
  return Number.isInteger(tile) && tile >= 0 && tile < WALL_MAX_SLOTS;
}

// Já está noutro quadro j: troca slots[j] e slots[tile]. Já está em tile: igual.
// Senão, substitui. Completa com null até tile. tile fora de 0..63: devolve slots.
export function dropOnTile(slots: Slot[], tile: number, t: Tab): Slot[] {
  if (!validTile(tile)) return slots;
  const out = [...slots];
  while (out.length <= tile) out.push(null);

  const key = slotKey(t);
  const from = out.findIndex((s, j) => j !== tile && s !== null && slotKey(s) === key);
  if (from >= 0) {
    const atTile = out[tile];
    out[from] = atTile;
  }
  out[tile] = t;
  return out;
}

// Limita o destino de um arrasto Kanban. No Ajustar (isFit), trava no último índice ocupado para que
// arrastar sobre vazios no fim já encaixe onde o cartão cairá após compactSlots.
export function clampKanbanTarget(occupied: readonly boolean[], from: number, target: number, isFit: boolean): number {
  const n = occupied.length;
  if (n <= 0) return 0;
  let last = n - 1;
  if (isFit) {
    last = -1;
    for (let i = 0; i < n; i++) if (occupied[i]) last = i;
    if (last < 0) return 0;
  }
  const t = Number.isInteger(target) ? target : from;
  return Math.max(0, Math.min(t, last));
}

// Mapeia cada slot de destino -> índice de origem para o FLIP ao vivo estilo Kanban.
// Em grade fixa sobre célula vazia, faz troca direta; em Ajustar ou sobre célula ocupada, desloca os vizinhos.
export function kanbanReorderIndices(occupied: readonly boolean[], from: number, target: number, isFit: boolean): number[] {
  const n = occupied.length;
  const identity = Array.from({ length: n }, (_, i) => i);
  if (!Number.isInteger(from) || !Number.isInteger(target) || from < 0 || from >= n || target < 0 || target >= n || from === target) {
    return identity;
  }
  const clamped = clampKanbanTarget(occupied, from, target, isFit);
  if (clamped === from) return identity;
  if (!isFit && !occupied[clamped]) {
    const out = [...identity];
    out[from] = clamped;
    out[clamped] = from;
    return out;
  }
  const out = [...identity];
  const [moved] = out.splice(from, 1);
  out.splice(clamped, 0, moved);
  return out;
}

// Move uma tarefa já no Mural para tile: em grade fixa sobre vazio, move direto; caso contrário desloca os vizinhos (Kanban).
// Idempotente: se t já ocupa tile, devolve slots intacto.
export function moveSlot(slots: Slot[], tile: number, t: Tab, isFit: boolean): Slot[] {
  if (!validTile(tile)) return slots;
  const key = slotKey(t);
  if (tile < slots.length && slots[tile] !== null && slotKey(slots[tile]!) === key) return slots;
  const from = slots.findIndex((s) => s !== null && slotKey(s) === key);
  if (from < 0) return dropOnTile(slots, tile, t);
  const out = [...slots];
  while (out.length <= tile) out.push(null);
  if (!isFit && out[tile] === null) {
    out[from] = null;
    out[tile] = t;
    return out;
  }
  const [moved] = out.splice(from, 1);
  out.splice(tile, 0, moved);
  return out;
}

// Sessão fora de views[].sessions vira null, menos as de workspace com error.
// views vazio: devolve slots sem mudar (lista ainda não chegou).
export function pruneSlots(slots: Slot[], views: ViewLike[]): Slot[] {
  if (views.length === 0) return slots;
  const { alive, keep } = pruneSets(views);
  return slots.map((s) => (s === null || keepsTab(s, alive, keep) ? s : null));
}

// Ajustar (af e bf): as tarefas em sequência, sem buraco. A grade sai de quantas tarefas há; um null
// no meio empurraria a última para fora dela ([A, null, C] daria 2 quadros e C no terceiro).
export function compactSlots(slots: Slot[]): Slot[] {
  return slots.filter((s) => s !== null);
}

// Primeiro quadro livre entre os tileCount primeiros (layouts de grade fixa); -1 sem vaga. Uma posição
// depois do último guardado também é livre. O teto é o de posições guardadas (WALL_MAX_SLOTS).
export function firstFreeTile(slots: Slot[], tileCount: number): number {
  const n = Math.min(Math.max(0, Math.floor(tileCount)), WALL_MAX_SLOTS);
  for (let i = 0; i < n; i++) if (i >= slots.length || slots[i] === null) return i;
  return -1;
}

// Onde uma tarefa nova entra. No Ajustar (fit) as tarefas ficam em sequência e a grade cresce com elas: o
// próximo quadro é o seguinte ao último. Nos outros layouts, o primeiro livre. -1: não há vaga.
export function nextTile(slots: Slot[], tileCount: number, fit: boolean): number {
  if (!fit) return firstFreeTile(slots, tileCount);
  const used = compactSlots(slots).length;
  return used < WALL_MAX_SLOTS ? used : -1;
}

// A disposição com a tarefa no próximo quadro livre. null: ela já está no Mural, ou não há vaga.
export function placeNew(slots: Slot[], tileCount: number, fit: boolean, t: Tab): Slot[] | null {
  const key = slotKey(t);
  if (slots.some((s) => s !== null && slotKey(s) === key)) return null;
  const at = nextTile(slots, tileCount, fit);
  if (at < 0) return null;
  // No Ajustar parte-se da sequência sem buracos, para o índice contar tarefas e não posições.
  return dropOnTile(fit ? compactSlots(slots) : slots, at, t);
}

// O que a lista de "Pôr no Mural…" precisa de cada quadro: o mesmo que wall.WallFrames diz (a forma é
// estrutural para este módulo seguir sem DOM e sem importar o mural).
export interface PutFrames {
  fit: boolean;
  free: number;
  tiles: ({ title: string; machine: string } | null)[];
}

export interface PutChoice {
  label: string;
  sub: string;
  tile: number;
}

// As escolhas de "Pôr no Mural…", em ordem. Em cima, o primeiro quadro livre (no Ajustar, o fim da fila);
// depois cada quadro, dizendo se está vazio ou quem sai dele. O livre aparece uma vez só (no atalho), e no
// Ajustar o quadro vazio é só a sobra da grade e fica de fora.
export function putChoices(f: PutFrames): PutChoice[] {
  const out: PutChoice[] = [];
  if (f.free >= 0) out.push({ label: f.fit ? "No fim" : "Primeiro quadro livre", sub: `Quadro ${f.free + 1}`, tile: f.free });
  f.tiles.forEach((t, i) => {
    if (t === null && (f.fit || i === f.free)) return;
    const who = t === null ? "vazio" : `no lugar de ${t.title}${t.machine === "" ? "" : ` · ${t.machine}`}`;
    out.push({ label: `Quadro ${i + 1}`, sub: who, tile: i });
  });
  return out;
}

// Tira os null do fim.
export function trimSlots(slots: Slot[]): Slot[] {
  let end = slots.length;
  while (end > 0 && slots[end - 1] === null) end--;
  return slots.slice(0, end);
}

export function sameSlots(a: Slot[], b: Slot[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((s, i) => {
    const o = b[i];
    if (s === null || o === null) return s === o;
    return slotKey(s) === slotKey(o);
  });
}

// Chaves das sessões nos quadros visíveis (os primeiros tileCount).
export function onWallKeys(slots: Slot[], tileCount: number): Set<string> {
  const keys = new Set<string>();
  for (const s of slots.slice(0, tileCount)) {
    if (s !== null) keys.add(slotKey(s));
  }
  return keys;
}

// tamanho tileCount; true nos primeiros `max` quadros ocupados.
export function liveMask(slots: Slot[], tileCount: number, max: number = WALL_LIVE_MAX): boolean[] {
  const mask: boolean[] = [];
  let live = 0;
  for (let i = 0; i < tileCount; i++) {
    const on = i < slots.length && slots[i] !== null && live < max;
    if (on) live++;
    mask.push(on);
  }
  return mask;
}
