// Atualização periódica da lista de sessões: a cada intervalo, só com a página visível,
// sem sobrepor pedidos. now() não espera o intervalo: se já há pedido em curso, roda um a mais depois.
// Depois de um erro a espera dobra (2, 4, 8, 16 s) até POLL_MAX_MS; um acerto volta ao intervalo. Erro é o
// load rejeitar: quem chama deixa o erro subir (depois de mostrá-lo), em vez de engoli-lo.

export interface PollDoc {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}

export interface PollOpts {
  intervalMs?: number | (() => number);
  // Teto da espera depois de erros seguidos.
  maxMs?: number;
  doc?: PollDoc;
}

export interface Poller {
  start(): void;
  stop(): void;
  now(): void;
}

export const POLL_MS = 2000;
export const POLL_MAX_MS = 30_000;

// Espera até o próximo pedido depois de `failures` erros seguidos: o intervalo sem erro; com erro, ele
// dobrado a cada erro a mais (1 erro: o próprio intervalo; 2: o dobro; 3: o quádruplo...), até o teto.
export function pollDelay(base: number, failures: number, max: number = POLL_MAX_MS): number {
  if (!(failures >= 1)) return base;
  // 2 ** n estoura para Infinity com contagens enormes; min com o teto segura.
  return Math.min(max, base * 2 ** (failures - 1));
}

export function createPoller(load: () => Promise<void>, opts: PollOpts = {}): Poller {
  const every = opts.intervalMs ?? POLL_MS;
  const max = opts.maxMs ?? POLL_MAX_MS;
  const doc: PollDoc = opts.doc ?? document;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy = false;
  let queued = false;
  let failures = 0;

  const disarm = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  // O próximo pedido sai depois do fim deste: a espera conta do acerto ou do erro, e dois nunca se sobrepõem.
  const arm = (): void => {
    disarm();
    if (!running || busy || doc.visibilityState !== "visible") return;
    const base = typeof every === "function" ? every() : every;
    timer = setTimeout(tick, pollDelay(base, failures, max));
  };

  const run = (): void => {
    disarm();
    busy = true;
    queued = false;
    let p: Promise<void>;
    try {
      p = load();
    } catch (e) {
      p = Promise.reject(e);
    }
    void p
      .then(
        () => {
          failures = 0;
        },
        () => {
          failures += 1;
        },
      )
      .finally(() => {
        busy = false;
        if (queued && running) run();
        else arm();
      });
  };

  function tick(): void {
    timer = null;
    if (!busy) run();
  }

  const now = (): void => {
    if (!running) return;
    if (busy) queued = true;
    else run();
  };

  const onVisibility = (): void => {
    if (!running) return;
    if (doc.visibilityState === "visible") now();
    else disarm();
  };

  return {
    start() {
      if (running) return;
      running = true;
      failures = 0;
      doc.addEventListener("visibilitychange", onVisibility);
      onVisibility();
    },
    stop() {
      running = false;
      disarm();
      doc.removeEventListener("visibilitychange", onVisibility);
    },
    now,
  };
}
