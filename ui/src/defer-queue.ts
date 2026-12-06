// Fila de pedidos adiados: o pedido só sai depois de uma janela, e dá para cancelá-lo antes (Desfazer)
// ou despejá-lo todo de uma vez (a página vai embora). Sem DOM, testada em node.
// Serve ao arquivar: o motor encerra o processo ao arquivar, então o pedido não pode sair antes de o dono
// ter a chance de desistir.

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

// timer: a janela passou. flush: despejado antes da hora (página escondida ou fechada).
export type RunReason = "timer" | "flush";

export interface DeferredQueue {
  // Agenda o pedido. false: a chave já espera (vale o primeiro pedido, com o prazo dele).
  schedule(key: string, run: (why: RunReason) => void | Promise<void>, delayMs?: number): boolean;
  // true: ainda esperava e agora não sai mais.
  cancel(key: string): boolean;
  // Roda tudo agora. Devolve quantos eram.
  flush(): number;
  has(key: string): boolean;
  // Chaves que esperam, na ordem em que entraram.
  keys(): string[];
}

export interface QueueOpts {
  delayMs?: number;
  // A fila mudou (entrou, saiu, rodou). keys() já mostra a fila nova.
  onChange?: () => void;
  timers?: Timers;
}

export const DEFAULT_DELAY_MS = 5000;

const globalTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

interface Entry {
  run: (why: RunReason) => void | Promise<void>;
  handle: unknown;
}

export function createDeferredQueue(opts: QueueOpts = {}): DeferredQueue {
  const delay = opts.delayMs ?? DEFAULT_DELAY_MS;
  const timers = opts.timers ?? globalTimers;
  const pending = new Map<string, Entry>();
  const changed = (): void => opts.onChange?.();

  // O pedido sai da fila antes de rodar. O erro dele é de quem o agendou (trata no próprio pedido); o que
  // escapar vai para o console, e um pedido que falha não pode derrubar os outros.
  const fire = (key: string, why: RunReason): boolean => {
    const e = pending.get(key);
    if (!e) return false;
    pending.delete(key);
    timers.clear(e.handle);
    const failed = (err: unknown): void => console.error(`Pedido adiado "${key}" falhou:`, err);
    try {
      void Promise.resolve(e.run(why)).catch(failed);
    } catch (err) {
      failed(err);
    }
    return true;
  };

  return {
    schedule(key, run, delayMs) {
      if (pending.has(key)) return false;
      const handle = timers.set(() => {
        if (fire(key, "timer")) changed();
      }, delayMs ?? delay);
      pending.set(key, { run, handle });
      changed();
      return true;
    },
    cancel(key) {
      const e = pending.get(key);
      if (!e) return false;
      pending.delete(key);
      timers.clear(e.handle);
      changed();
      return true;
    },
    flush() {
      const keys = [...pending.keys()];
      for (const k of keys) fire(k, "flush");
      if (keys.length > 0) changed();
      return keys.length;
    },
    has: (key) => pending.has(key),
    keys: () => [...pending.keys()],
  };
}

// Depois que o pedido saiu, a linha continua escondida até a lista do motor deixar de trazer a tarefa
// (senão ela piscaria de volta até a próxima carga) ou até maxMs (o pedido pode ter falhado em silêncio).
// sent: chave -> quando saiu. Lista ainda vazia (não chegou) não decide nada: só vale o tempo.
export function stillHidden(
  sent: ReadonlyMap<string, number>,
  views: readonly { workspace: { id: string }; sessions: readonly { id: string }[] }[],
  now: number,
  maxMs = 15_000,
): Map<string, number> {
  const listed = new Set(views.flatMap((v) => v.sessions.map((s) => `${v.workspace.id}/${s.id}`)));
  const out = new Map<string, number>();
  for (const [key, at] of sent) {
    if (now - at >= maxMs) continue;
    if (views.length > 0 && !listed.has(key)) continue;
    out.set(key, at);
  }
  return out;
}
