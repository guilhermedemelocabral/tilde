// Pool LRU de abas de terminal mantidas quentes (keep-warm) na troca de aba.
// Funções puras, sem DOM.
import type { Tab } from "./state";

export const MAX_WARM_TABS = 8;

export function tabKey(t: Tab): string {
  return `${t.wsId}/${t.sid}`;
}

// ID seguro e sem colisão para o textarea do xterm (ex.: "app.api" vs "app-api").
export function safeIdFor(key: string): string {
  const base = key.replace(/[^a-zA-Z0-9_-]/g, "-");
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${base}-${(hash >>> 0).toString(36)}`;
}

// Move `key` para o fim da lista (mais recentemente usada). Não altera a entrada.
export function touchKey(lru: string[], key: string): string[] {
  const next = lru.filter((k) => k !== key);
  next.push(key);
  return next;
}

// Devolve as chaves mais antigas a descartar para caber em `max`, nunca descartando `activeKey`.
export function evictKeys(lru: string[], max = MAX_WARM_TABS, activeKey?: string): string[] {
  const cap = Math.max(1, max);
  if (lru.length <= cap) return [];
  const need = lru.length - cap;
  const drop: string[] = [];
  for (const k of lru) {
    if (drop.length >= need) break;
    if (activeKey !== undefined && k === activeKey) continue;
    drop.push(k);
  }
  return drop;
}
