import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  BLOCKED_NOTE,
  backoffDelay,
  bannerSpeaks,
  clampDim,
  CONNECTED_TEXT,
  CONNECTING_NOTICE_MS,
  createAttachSocket,
  dimLine,
  FONT_DEFAULT,
  inputBlocked,
  LINK_IDLE,
  linkBanner,
  linkRecovered,
  linkStep,
  nextFontSize,
  needsResize,
  parseFontSize,
  RECONNECTED_TEXT,
  type AttachSocket,
  type AttachSocketOpts,
  type LinkState,
} from "./reconnect";

describe("reconnect", () => {
  test("sequência de espera 0,5 / 1 / 2 / 4 / 5 e depois 5", () => {
    const seq = [0, 1, 2, 3, 4, 5, 6, 40].map(backoffDelay);
    expect(seq).toEqual([500, 1000, 2000, 4000, 5000, 5000, 5000, 5000]);
  });

  test("clampDim limita entre 1 e 1000 e trata valores inválidos", () => {
    expect(clampDim(0)).toBe(1);
    expect(clampDim(-5)).toBe(1);
    expect(clampDim(80.7)).toBe(80);
    expect(clampDim(5000)).toBe(1000);
    expect(clampDim(Number.NaN)).toBe(1);
  });

  test("needsResize só quando cols ou rows mudam", () => {
    const last = { cols: 80, rows: 24 };
    expect(needsResize(last, 80, 24)).toBe(false);
    expect(needsResize(last, 81, 24)).toBe(true);
    expect(needsResize(last, 80, 25)).toBe(true);
    expect(needsResize(null, 80, 24)).toBe(true);
  });

  test("parseFontSize: padrão 14, limites 10 e 24", () => {
    expect(FONT_DEFAULT).toBe(14);
    expect(parseFontSize(null)).toBe(14);
    expect(parseFontSize("abc")).toBe(14);
    expect(parseFontSize("9")).toBe(10);
    expect(parseFontSize("30")).toBe(24);
    expect(parseFontSize("16")).toBe(16);
  });

  test("nextFontSize passo de 1 dentro dos limites", () => {
    expect(nextFontSize(14, 1)).toBe(15);
    expect(nextFontSize(14, -1)).toBe(13);
    expect(nextFontSize(10, -1)).toBe(10);
    expect(nextFontSize(24, 1)).toBe(24);
  });
});

// ---------------------------------------------------------------------------------------------
// Estado e texto da faixa "Reconectando…" (puros).
// ---------------------------------------------------------------------------------------------

describe("linkStep", () => {
  const idle: LinkState = LINK_IDLE;

  test("começa parado: sem faixa", () => {
    expect(idle).toEqual({ phase: "idle", tries: 0, notice: false });
    expect(linkBanner(idle)).toBeNull();
  });

  test("abriu: no ar e zera a contagem; caiu: fora do ar e conta uma tentativa por vez", () => {
    let s = linkStep(idle, "lost");
    expect(s).toEqual({ phase: "down", tries: 1, notice: false });
    s = linkStep(s, "lost");
    s = linkStep(s, "lost");
    expect(s).toEqual({ phase: "down", tries: 3, notice: false });
    s = linkStep(s, "open");
    expect(s).toEqual({ phase: "up", tries: 0, notice: false });
    // Nova queda depois de reconectar começa de novo em 1 (a espera do recuo é outra conta).
    expect(linkStep(s, "lost")).toEqual({ phase: "down", tries: 1, notice: false });
  });

  test("fechado de propósito (troca de aba, página escondida, quadro desligado): parado, sem contagem", () => {
    expect(linkStep({ phase: "down", tries: 4, notice: false }, "stop")).toEqual(idle);
    expect(linkStep({ phase: "up", tries: 0, notice: false }, "stop")).toEqual(idle);
    expect(linkStep({ phase: "gone", tries: 0, notice: false }, "stop")).toEqual(idle);
  });

  test("sessão acabou: a faixa não volta com as tentativas seguintes, só com uma abertura de verdade", () => {
    let s = linkStep({ phase: "down", tries: 2, notice: false }, "gone");
    expect(s).toEqual({ phase: "gone", tries: 0, notice: false });
    // O quadro ainda tenta de novo depois do exit: continua sem faixa.
    s = linkStep(s, "lost");
    s = linkStep(s, "lost");
    expect(s.phase).toBe("gone");
    expect(linkBanner(s)).toBeNull();
    expect(linkStep(s, "open")).toEqual({ phase: "up", tries: 0, notice: false });
  });

  test("conectando: connect leva de parado a conectando; a queda conta; a abertura zera", () => {
    let s = linkStep(idle, "connect");
    expect(s).toEqual({ phase: "connecting", tries: 0, notice: false });
    expect(linkStep(s, "connect")).toBe(s); // já conectando: nada muda
    expect(linkStep(s, "open")).toEqual({ phase: "up", tries: 0, notice: false });
    expect(linkStep(s, "lost")).toEqual({ phase: "down", tries: 1, notice: false });
    expect(linkStep(s, "stop")).toEqual(idle);
    expect(linkStep(s, "gone").phase).toBe("gone");
    // Depois de uma queda, a nova tentativa mantém a contagem (a faixa não pisca nem recomeça).
    s = linkStep(linkStep(idle, "lost"), "lost");
    expect(s).toEqual({ phase: "down", tries: 2, notice: false });
    s = linkStep(s, "connect");
    expect(s).toEqual({ phase: "connecting", tries: 2, notice: false });
    expect(linkStep(s, "lost")).toEqual({ phase: "down", tries: 3, notice: false });
  });

  test("conectando depois de sessão encerrada continua encerrado (sem faixa)", () => {
    const gone = linkStep(idle, "gone");
    expect(linkStep(gone, "connect")).toBe(gone);
  });

  test("a faixa do conectando pede-se por demora (slow) ou por tecla bloqueada (blocked), só na primeira vez", () => {
    const silent = linkStep(idle, "connect");
    for (const e of ["slow", "blocked"] as const) {
      const s = linkStep(silent, e);
      expect(s).toEqual({ phase: "connecting", tries: 0, notice: true });
      expect(linkBanner(s)?.text).toBe("Conectando…");
      expect(linkStep(s, e)).toBe(s); // repetido: nada muda
    }
    // O aviso some com qualquer saída do conectando.
    const shown = linkStep(silent, "blocked");
    expect(linkStep(shown, "open")).toEqual({ phase: "up", tries: 0, notice: false });
    expect(linkStep(shown, "lost")).toEqual({ phase: "down", tries: 1, notice: false });
    expect(linkStep(shown, "stop")).toEqual(idle);
  });

  test("tecla bloqueada ou demora fora do conectando não mudam nada (parado, no ar, fora do ar, encerrado, tentativa em curso)", () => {
    const states: LinkState[] = [
      idle,
      { phase: "up", tries: 0, notice: false },
      { phase: "down", tries: 2, notice: false },
      { phase: "gone", tries: 0, notice: false },
      { phase: "connecting", tries: 2, notice: false },
    ];
    for (const s of states) {
      expect(linkStep(s, "slow")).toBe(s);
      expect(linkStep(s, "blocked")).toBe(s);
    }
  });
});

describe("linkBanner", () => {
  test("fora do ar: texto com o número da tentativa e o aviso de que a digitação não chega", () => {
    expect(BLOCKED_NOTE).toBe("o que você digitar agora não chega");
    expect(linkBanner({ phase: "down", tries: 1, notice: false })).toEqual({
      text: "Reconectando…",
      count: "(tentativa 1)",
      note: "o que você digitar agora não chega",
    });
    expect(linkBanner({ phase: "down", tries: 12, notice: false })?.count).toBe("(tentativa 12)");
  });

  test("tentativa nunca abaixo de 1", () => {
    expect(linkBanner({ phase: "down", tries: 0, notice: false })?.count).toBe("(tentativa 1)");
  });

  test("sem faixa quando parado, no ar ou com a sessão encerrada", () => {
    expect(linkBanner({ phase: "idle", tries: 0, notice: false })).toBeNull();
    expect(linkBanner({ phase: "up", tries: 0, notice: false })).toBeNull();
    expect(linkBanner({ phase: "gone", tries: 0, notice: false })).toBeNull();
  });

  test("fora do ar e conectando bloqueiam a entrada, desde o começo do conectando (com ou sem faixa)", () => {
    expect(inputBlocked({ phase: "down", tries: 2, notice: false })).toBe(true);
    expect(inputBlocked({ phase: "connecting", tries: 0, notice: false })).toBe(true);
    expect(inputBlocked({ phase: "connecting", tries: 0, notice: true })).toBe(true);
    expect(inputBlocked({ phase: "connecting", tries: 3, notice: false })).toBe(true);
    expect(inputBlocked({ phase: "up", tries: 0, notice: false })).toBe(false);
    expect(inputBlocked({ phase: "idle", tries: 0, notice: false })).toBe(false);
    expect(inputBlocked({ phase: "gone", tries: 0, notice: false })).toBe(false);
  });

  test("conectando, primeira vez: sem faixa até passar CONNECTING_NOTICE_MS; depois, ou na hora de uma tecla bloqueada, 'Conectando…'", () => {
    expect(CONNECTING_NOTICE_MS).toBe(1000);
    const silent: LinkState = { phase: "connecting", tries: 0, notice: false };
    expect(linkBanner(silent)).toBeNull();
    const late = linkBanner({ ...silent, notice: true });
    expect(late).toEqual({ text: "Conectando…", count: "", note: "o que você digitar agora não chega" });
    // O mesmo aviso de entrada bloqueada do "Reconectando…".
    expect(late?.note).toBe(BLOCKED_NOTE);
  });

  test("conectando depois de uma queda (tentativa em curso) segue com o 'Reconectando…' e a contagem, sem piscar", () => {
    const b = linkBanner({ phase: "connecting", tries: 2, notice: false });
    expect(b).toEqual({ text: "Reconectando…", count: "(tentativa 2)", note: BLOCKED_NOTE });
    expect(b).toEqual(linkBanner({ phase: "down", tries: 2, notice: false }));
  });
});

describe("linkRecovered (anúncio quando a conexão volta)", () => {
  const shownDown = linkBanner({ phase: "down", tries: 2, notice: false });
  const shownConnecting = linkBanner({ phase: "connecting", tries: 0, notice: true });

  test("faixa estava à vista e o socket abriu: avisa uma vez, com o texto de cada caso", () => {
    expect(RECONNECTED_TEXT).toBe("Conectado de novo.");
    expect(CONNECTED_TEXT).toBe("Conectado.");
    const up: LinkState = { phase: "up", tries: 0, notice: false };
    expect(linkRecovered(shownDown, up)).toBe("Conectado de novo.");
    expect(linkRecovered(shownConnecting, up)).toBe("Conectado.");
  });

  test("sem faixa antes, ou a faixa saiu por outro motivo (parou, sessão acabou): não anuncia", () => {
    const up: LinkState = { phase: "up", tries: 0, notice: false };
    expect(linkRecovered(null, up)).toBeNull();
    expect(linkRecovered(shownDown, { phase: "idle", tries: 0, notice: false })).toBeNull();
    expect(linkRecovered(shownDown, { phase: "gone", tries: 0, notice: false })).toBeNull();
    expect(linkRecovered(shownDown, { phase: "down", tries: 3, notice: false })).toBeNull();
  });
});

// Medido na Task 13 (Mural com 4 quadros, cada socket abrindo em 2,5 s): cada quadro anunciava a própria faixa,
// e uma queda virava 4 "Reconectando…" seguidos de 4 "Conectado de novo.". Só fala quem tem o foco.
describe("bannerSpeaks (quem anuncia a faixa ao leitor de tela)", () => {
  test("o terminal principal anuncia sempre (é um só)", () => {
    expect(bannerSpeaks("main", false)).toBe(true);
    expect(bannerSpeaks("main", true)).toBe(true);
  });

  test("um quadro do Mural só anuncia com o foco dentro dele", () => {
    expect(bannerSpeaks("tile", true)).toBe(true);
    expect(bannerSpeaks("tile", false)).toBe(false);
  });

  // A cola com o DOM (link-banner.ts pede a regra ao criar a faixa e a cada foco que entra ou sai do quadro) não tem
  // teste aqui (ambiente node): foi medida no navegador (Task 13, 4 quadros com sockets lentos).
});

describe("dimLine", () => {
  test("texto do servidor vira uma linha apagada; controles viram espaço", () => {
    expect(dimLine("falha\x07 ruim")).toBe("\x1b[2mfalha  ruim\x1b[0m\r\n");
    expect(dimLine("a\nb\x1b[31mc")).toBe("\x1b[2ma b [31mc\x1b[0m\r\n");
    expect(dimLine("\x7f")).toBe("\x1b[2m \x1b[0m\r\n");
  });
});

// ---------------------------------------------------------------------------------------------
// Cliente do socket, com um WebSocket falso e relógio falso.
// ---------------------------------------------------------------------------------------------

class FakeSocket {
  readyState = 0; // CONNECTING
  binaryType = "";
  sent: (string | Uint8Array)[] = [];
  closedWith: number | null = null;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;

  send(d: string | Uint8Array): void {
    if (this.readyState !== 1) throw new Error("socket fechado");
    this.sent.push(d);
  }
  close(code?: number): void {
    this.closedWith = code ?? 1005;
    this.readyState = 3;
  }
  // O que o navegador faz sozinho.
  serverOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverMessage(data: unknown): void {
    this.onmessage?.({ data });
  }
  serverClose(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
  // Só os textos enviados, sem os bytes.
  texts(): string[] {
    return this.sent.filter((x): x is string => typeof x === "string");
  }
}

interface Rig {
  client: AttachSocket;
  sockets: FakeSocket[];
  data: Uint8Array[];
  links: LinkState[];
  calls: { gone: number; retry: number; opened: number; closed: number; message: number; openError: number };
  flags: { canRetry: boolean };
}

function rig(over: Partial<AttachSocketOpts> = {}): Rig {
  const sockets: FakeSocket[] = [];
  const data: Uint8Array[] = [];
  const links: LinkState[] = [];
  const calls = { gone: 0, retry: 0, opened: 0, closed: 0, message: 0, openError: 0 };
  const flags = { canRetry: true };
  const r = {} as Rig;
  const client = createAttachSocket({
    open: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s as unknown as WebSocket;
    },
    onData: (b) => data.push(b),
    onGone: () => {
      calls.gone += 1;
    },
    exit: "stop",
    canRetry: () => flags.canRetry,
    retry: () => {
      calls.retry += 1;
      client.connect();
    },
    onOpen: () => {
      calls.opened += 1;
    },
    onMessage: () => {
      calls.message += 1;
    },
    onClosed: () => {
      calls.closed += 1;
    },
    onOpenError: () => {
      calls.openError += 1;
    },
    onLink: (s) => links.push(s),
    ...over,
  });
  Object.assign(r, { client, sockets, data, links, calls, flags });
  return r;
}

const text = (b: Uint8Array): string => new TextDecoder().decode(b);

describe("createAttachSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("abre o socket em modo arraybuffer e passa a estar no ar na abertura", () => {
    const t = rig();
    expect(t.client.connect()).toBe(true);
    const s = t.sockets[0];
    expect(s.binaryType).toBe("arraybuffer");
    expect(t.client.hasSocket()).toBe(true);
    expect(t.client.isOpen()).toBe(false);
    expect(t.calls.opened).toBe(0);
    s.serverOpen();
    expect(t.client.isOpen()).toBe(true);
    expect(t.calls.opened).toBe(1);
    expect(t.client.link()).toEqual({ phase: "up", tries: 0, notice: false });
  });

  test("não abre segundo socket com um já ativo", () => {
    const t = rig();
    t.client.connect();
    expect(t.client.connect()).toBe(false);
    expect(t.sockets).toHaveLength(1);
  });

  test("sem token (open devolve null): não conecta e o estado não muda", () => {
    const t = rig({ open: () => null });
    expect(t.client.connect()).toBe(false);
    expect(t.client.hasSocket()).toBe(false);
    expect(t.client.retryPending()).toBe(false);
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    expect(t.links).toEqual([]);
  });

  test("open que falha: avisa, conta como tentativa e agenda a próxima", () => {
    const t = rig({
      open: () => {
        throw new Error("URL inválida");
      },
    });
    expect(t.client.connect()).toBe(false);
    expect(t.calls.openError).toBe(1);
    expect(t.client.hasSocket()).toBe(false);
    expect(t.client.retryPending()).toBe(true);
    expect(t.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
  });

  test("reconecta com recuo 0,5 / 1 / 2 / 4 / 5 / 5 s enquanto as tentativas falham", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose(); // a queda
    for (const [i, delay] of [500, 1000, 2000, 4000, 5000, 5000].entries()) {
      expect(t.sockets).toHaveLength(i + 1);
      vi.advanceTimersByTime(delay - 1);
      expect(t.sockets).toHaveLength(i + 1); // ainda esperando
      vi.advanceTimersByTime(1);
      expect(t.sockets).toHaveLength(i + 2); // tentou
      expect(t.calls.retry).toBe(i + 1);
      t.sockets[i + 1].serverClose(); // a tentativa falhou sem abrir
    }
  });

  test("conexão aberta por 10 s zera o recuo; queda antes disso mantém o recuo crescendo", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose();
    vi.advanceTimersByTime(500); // tentativa 1 (recuo passa a 1000)
    t.sockets[1].serverOpen();
    vi.advanceTimersByTime(9_000); // não chegou a 10 s
    t.sockets[1].serverClose();
    vi.advanceTimersByTime(999);
    expect(t.sockets).toHaveLength(2);
    vi.advanceTimersByTime(1); // esperou 1 s, não 0,5
    expect(t.sockets).toHaveLength(3);

    t.sockets[2].serverOpen();
    vi.advanceTimersByTime(10_000); // estável: zera
    expect(t.client.attempt()).toBe(0);
    t.sockets[2].serverClose();
    vi.advanceTimersByTime(500);
    expect(t.sockets).toHaveLength(4);
  });

  test("manda ping a cada 25 s e o pong cancela o prazo", () => {
    const t = rig();
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    vi.advanceTimersByTime(24_999);
    expect(s.texts()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(s.texts()).toEqual(['{"type":"ping"}']);
    s.serverMessage('{"type":"pong"}');
    vi.advanceTimersByTime(10_000);
    expect(s.closedWith).toBeNull(); // pong chegou: segue aberto
    expect(t.client.isOpen()).toBe(true);
    vi.advanceTimersByTime(15_000);
    expect(s.texts()).toHaveLength(2); // segundo ping
  });

  test("ping sem pong em 10 s: fecha o socket, agenda a nova tentativa e mostra a faixa", () => {
    const t = rig();
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    vi.advanceTimersByTime(25_000); // ping
    vi.advanceTimersByTime(9_999);
    expect(s.closedWith).toBeNull();
    vi.advanceTimersByTime(1);
    expect(s.closedWith).toBe(1000);
    expect(t.client.hasSocket()).toBe(false);
    expect(t.calls.closed).toBe(1);
    expect(t.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
    vi.advanceTimersByTime(500);
    expect(t.sockets).toHaveLength(2);
  });

  test("ping sem pong com a página escondida: fecha, sem faixa e sem nova tentativa", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.flags.canRetry = false;
    vi.advanceTimersByTime(35_000);
    expect(t.sockets[0].closedWith).toBe(1000);
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    vi.advanceTimersByTime(60_000);
    expect(t.sockets).toHaveLength(1);
  });

  test("ping() fora do ar não faz nada e não arma prazo", () => {
    const t = rig();
    t.client.ping();
    t.client.connect();
    t.client.ping(); // ainda abrindo
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose();
    vi.advanceTimersByTime(60_000);
    expect(t.sockets[0].texts()).toEqual([]);
  });

  test.each([
    ["exit", '{"type":"exit"}'],
    ["session_gone", '{"type":"error","code":"session_gone"}'],
  ])("%s com exit 'stop': avisa, deixa o socket e não reconecta quando ele fecha", (_name, msg) => {
    const t = rig({ exit: "stop" });
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    s.serverMessage(msg);
    expect(t.calls.gone).toBe(1);
    expect(s.closedWith).toBeNull(); // o servidor é quem fecha
    expect(t.client.link()).toEqual({ phase: "gone", tries: 0, notice: false });
    s.serverClose();
    expect(t.client.retryPending()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(t.sockets).toHaveLength(1);
    expect(t.calls.retry).toBe(0);
    expect(linkBanner(t.client.link())).toBeNull();
  });

  test.each([
    ["exit", '{"type":"exit"}'],
    ["session_gone", '{"type":"error","code":"session_gone"}'],
  ])("%s com exit 'retry': fecha na hora, avisa e tenta de novo pelo recuo, sem faixa", (_name, msg) => {
    const t = rig({ exit: "retry" });
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    s.serverMessage(msg);
    expect(t.calls.gone).toBe(1);
    expect(s.closedWith).toBe(1000);
    expect(t.client.hasSocket()).toBe(false);
    expect(t.calls.closed).toBe(1);
    expect(t.client.retryPending()).toBe(true);
    expect(t.client.link().phase).toBe("gone");
    vi.advanceTimersByTime(500);
    expect(t.sockets).toHaveLength(2);
    // A tentativa falha: a faixa continua de fora (a sessão acabou).
    t.sockets[1].serverClose();
    expect(linkBanner(t.client.link())).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(t.sockets).toHaveLength(3);
    // Se ainda existe e abre, volta ao normal.
    t.sockets[2].serverOpen();
    expect(t.client.link()).toEqual({ phase: "up", tries: 0, notice: false });
  });

  test("exit 'retry' com a página escondida: fecha e avisa, mas não agenda", () => {
    const t = rig({ exit: "retry" });
    t.client.connect();
    t.sockets[0].serverOpen();
    t.flags.canRetry = false;
    t.sockets[0].serverMessage('{"type":"exit"}');
    expect(t.calls.gone).toBe(1);
    expect(t.sockets[0].closedWith).toBe(1000);
    expect(t.client.retryPending()).toBe(false);
  });

  test("erro do servidor vira linha apagada no terminal; sem mensagem usa o código; sem nada, o texto padrão", () => {
    const t = rig();
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    s.serverMessage('{"type":"error","code":"x","message":"falha\\u0007 ruim"}');
    s.serverMessage('{"type":"error","code":"limite"}');
    s.serverMessage('{"type":"error"}');
    expect(t.data.map(text)).toEqual([
      "\x1b[2mfalha  ruim\x1b[0m\r\n",
      "\x1b[2mlimite\x1b[0m\r\n",
      "\x1b[2merro no terminal\x1b[0m\r\n",
    ]);
    expect(t.calls.gone).toBe(0);
    expect(t.client.link().phase).toBe("up");
  });

  test("bytes do terminal vão para onData; texto que não é JSON e tipos desconhecidos são ignorados", () => {
    const t = rig();
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    s.serverMessage(new Uint8Array([104, 105]).buffer);
    s.serverMessage("isso não é json");
    s.serverMessage("null"); // JSON válido que não é objeto
    s.serverMessage('{"type":"outra"}');
    expect(t.data.map(text)).toEqual(["hi"]);
    expect(t.calls.message).toBe(4); // onMessage vem antes de tratar qualquer mensagem
  });

  test("fechar de propósito: código 1000, sem reconexão, sem timers e sem faixa", () => {
    const t = rig();
    t.client.connect();
    const s = t.sockets[0];
    s.serverOpen();
    const staleClose = s.onclose;
    const staleMessage = s.onmessage;
    t.client.close();
    expect(s.closedWith).toBe(1000);
    expect(s.onopen).toBeNull();
    expect(s.onmessage).toBeNull();
    expect(s.onclose).toBeNull();
    expect(s.onerror).toBeNull();
    expect(t.client.hasSocket()).toBe(false);
    expect(t.calls.closed).toBe(0); // quem fecha sabe que fechou
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    // Evento atrasado do socket antigo não faz nada.
    staleClose?.({});
    staleMessage?.({ data: '{"type":"exit"}' });
    vi.advanceTimersByTime(60_000);
    expect(t.calls.gone).toBe(0);
    expect(t.sockets).toHaveLength(1);
    expect(s.texts()).toEqual([]); // o ping parou
  });

  test("evento de um socket que já foi trocado é ignorado", () => {
    const t = rig();
    t.client.connect();
    const old = t.sockets[0];
    old.serverOpen();
    const staleOpen = old.onopen;
    const staleClose = old.onclose;
    t.client.close();
    t.client.connect();
    const fresh = t.sockets[1];
    staleOpen?.({});
    staleClose?.({});
    expect(t.client.hasSocket()).toBe(true);
    expect(t.client.retryPending()).toBe(false);
    expect(t.calls.opened).toBe(1); // só a abertura do primeiro
    fresh.serverOpen();
    expect(t.calls.opened).toBe(2);
  });

  test("socket que fecha sozinho: onClosed, nova tentativa e faixa; com a página escondida, sem nada", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose();
    expect(t.calls.closed).toBe(1);
    expect(t.client.retryPending()).toBe(true);
    expect(linkBanner(t.client.link())?.count).toBe("(tentativa 1)");

    const hidden = rig();
    hidden.client.connect();
    hidden.sockets[0].serverOpen();
    hidden.flags.canRetry = false;
    hidden.sockets[0].serverClose();
    expect(hidden.calls.closed).toBe(1);
    expect(hidden.client.retryPending()).toBe(false);
    expect(hidden.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
  });

  test("faixa: conta as tentativas, cai uma por uma e some na reconexão", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose();
    expect(t.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
    vi.advanceTimersByTime(500);
    t.sockets[1].serverClose(); // falhou sem abrir
    expect(t.client.link()).toEqual({ phase: "down", tries: 2, notice: false });
    vi.advanceTimersByTime(1000);
    t.sockets[2].serverClose();
    expect(t.client.link()).toEqual({ phase: "down", tries: 3, notice: false });
    expect(linkBanner(t.client.link())?.count).toBe("(tentativa 3)");
    vi.advanceTimersByTime(2000);
    t.sockets[3].serverOpen();
    expect(t.client.link()).toEqual({ phase: "up", tries: 0, notice: false });
    expect(linkBanner(t.client.link())).toBeNull();
    // onLink só é chamado quando algo muda.
    expect(t.links).toEqual([
      { phase: "connecting", tries: 0, notice: false },
      { phase: "up", tries: 0, notice: false },
      { phase: "down", tries: 1, notice: false },
      { phase: "connecting", tries: 1, notice: false },
      { phase: "down", tries: 2, notice: false },
      { phase: "connecting", tries: 2, notice: false },
      { phase: "down", tries: 3, notice: false },
      { phase: "connecting", tries: 3, notice: false },
      { phase: "up", tries: 0, notice: false },
    ]);
  });

  test("scheduleRetry de fora conta uma tentativa e não duplica o agendamento", () => {
    const t = rig();
    t.client.scheduleRetry();
    t.client.scheduleRetry();
    expect(t.client.retryPending()).toBe(true);
    expect(t.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
    vi.advanceTimersByTime(500);
    expect(t.calls.retry).toBe(1);
    expect(t.client.retryPending()).toBe(false);
    t.client.clearRetry(); // sem agendamento: nada a fazer
    t.client.scheduleRetry();
    t.client.clearRetry();
    vi.advanceTimersByTime(60_000);
    expect(t.calls.retry).toBe(1);
  });

  test("setAttempt zera o recuo (o quadro religado recomeça em 0,5 s)", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverClose();
    vi.advanceTimersByTime(500);
    t.sockets[1].serverClose();
    vi.advanceTimersByTime(1000);
    t.sockets[2].serverClose();
    expect(t.client.attempt()).toBe(3);
    t.client.clearRetry();
    t.client.setAttempt(0);
    t.client.scheduleRetry();
    vi.advanceTimersByTime(500);
    expect(t.sockets).toHaveLength(4);
  });

  test("drop() fecha e tenta de novo; o prazo do quadro usa isto", () => {
    const t = rig();
    t.client.connect();
    t.client.drop();
    expect(t.sockets[0].closedWith).toBe(1000);
    expect(t.calls.closed).toBe(1);
    expect(t.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
    vi.advanceTimersByTime(500);
    expect(t.sockets).toHaveLength(2);
    t.client.drop();
    t.client.drop(); // sem socket: nada
    expect(t.calls.closed).toBe(2);
  });

  test("sendText e sendJson: só com o socket aberto, e dizem se enviaram", () => {
    const t = rig();
    expect(t.client.sendText("a")).toBe(false); // sem socket
    t.client.connect();
    const s = t.sockets[0];
    expect(t.client.sendText("a")).toBe(false); // ainda abrindo
    expect(t.client.sendJson({ type: "resize", cols: 80, rows: 24 })).toBe(false);
    s.serverOpen();
    expect(t.client.sendText("é\r")).toBe(true);
    expect(t.client.sendJson({ type: "resize", cols: 80, rows: 24 })).toBe(true);
    expect(Array.from(s.sent[0] as Uint8Array)).toEqual([0xc3, 0xa9, 0x0d]);
    expect(s.sent[1]).toBe('{"type":"resize","cols":80,"rows":24}');
    s.serverClose();
    expect(t.client.sendText("a")).toBe(false);
    expect(s.sent).toHaveLength(2); // nada foi enviado fora do ar
  });

  test("writeDim escreve a linha apagada pelo mesmo caminho da saída", () => {
    const t = rig();
    t.client.writeDim("a\nb");
    expect(t.data.map(text)).toEqual(["\x1b[2ma b\x1b[0m\r\n"]);
  });

  // --- conectando: nada é descartado sem aviso (I1) ---

  test("primeira conexão: durante o CONNECTING o estado é 'conectando', a entrada está bloqueada e ainda não há faixa", () => {
    const t = rig();
    t.client.connect();
    expect(t.sockets[0].readyState).toBe(0);
    expect(t.client.link()).toEqual({ phase: "connecting", tries: 0, notice: false });
    expect(inputBlocked(t.client.link())).toBe(true);
    expect(linkBanner(t.client.link())).toBeNull();
  });

  test("close() seguido de connect() (troca de aba, volta de 30 s escondida): lê 'conectando' durante o CONNECTING", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    expect(t.client.link().phase).toBe("up");
    t.client.close(); // troca de aba
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    t.client.connect();
    expect(t.sockets[1].readyState).toBe(0);
    expect(t.client.link()).toEqual({ phase: "connecting", tries: 0, notice: false });
    expect(inputBlocked(t.client.link())).toBe(true);
    t.sockets[1].serverOpen();
    expect(t.client.link().phase).toBe("up");
    expect(inputBlocked(t.client.link())).toBe(false);
  });

  test("conectando por mais de 1 s: a faixa 'Conectando…' aparece sozinha e some na abertura", () => {
    const t = rig();
    t.client.connect();
    vi.advanceTimersByTime(CONNECTING_NOTICE_MS - 1);
    expect(linkBanner(t.client.link())).toBeNull();
    vi.advanceTimersByTime(1);
    expect(linkBanner(t.client.link())).toEqual({ text: "Conectando…", count: "", note: BLOCKED_NOTE });
    t.sockets[0].serverOpen();
    expect(linkBanner(t.client.link())).toBeNull();
    expect(t.client.link().phase).toBe("up");
  });

  test("conexão que abre antes de 1 s nunca mostra a faixa (sem piscar a cada troca de aba)", () => {
    const t = rig();
    t.client.connect();
    vi.advanceTimersByTime(400);
    t.sockets[0].serverOpen();
    vi.advanceTimersByTime(5000);
    expect(t.links.map((s) => linkBanner(s))).toEqual([null, null]); // conectando, no ar
    expect(t.links.some((s) => s.notice)).toBe(false);
  });

  test("tecla, colagem ou tecla da barra bloqueada durante o CONNECTING: a faixa aparece na hora e nada é enviado", () => {
    const t = rig();
    t.client.connect();
    vi.advanceTimersByTime(100); // bem antes de 1 s
    expect(linkBanner(t.client.link())).toBeNull();
    expect(t.client.sendText("ls\r")).toBe(false);
    expect(linkBanner(t.client.link())).toEqual({ text: "Conectando…", count: "", note: BLOCKED_NOTE });
    expect(t.sockets[0].sent).toEqual([]); // nada chegou ao socket
    // Abrir leva a faixa embora e a digitação volta.
    t.sockets[0].serverOpen();
    expect(linkBanner(t.client.link())).toBeNull();
    expect(t.client.sendText("ls\r")).toBe(true);
  });

  test("redimensionar durante o CONNECTING não é tecla: não acende a faixa", () => {
    const t = rig();
    t.client.connect();
    expect(t.client.sendJson({ type: "resize", cols: 80, rows: 24 })).toBe(false);
    expect(linkBanner(t.client.link())).toBeNull();
  });

  test("tecla com o terminal parado de propósito (sem tentativa de conexão) não muda o estado", () => {
    const t = rig();
    expect(t.client.sendText("x")).toBe(false);
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    expect(t.links).toEqual([]);
  });

  test("tecla com o socket fora do ar não muda o estado (a faixa 'Reconectando…' já está à vista)", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose();
    const before = t.client.link();
    expect(t.client.sendText("x")).toBe(false);
    expect(t.client.link()).toBe(before);
  });

  test("tentativa que falha sem abrir: 'conectando' vira fora do ar e volta a conectando com a contagem, sem piscar", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverClose(); // não abriu
    expect(t.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
    expect(linkBanner(t.client.link())?.count).toBe("(tentativa 1)");
    vi.advanceTimersByTime(500);
    expect(t.client.link()).toEqual({ phase: "connecting", tries: 1, notice: false });
    // A faixa do conectando é a mesma do fora do ar: continua à vista.
    expect(linkBanner(t.client.link())).toEqual(linkBanner({ phase: "down", tries: 1, notice: false }));
    t.sockets[1].serverOpen();
    expect(t.client.link()).toEqual({ phase: "up", tries: 0, notice: false });
  });

  test("o aviso por demora não vaza: fechar de propósito, cair ou abrir apagam o relógio", () => {
    const t = rig();
    t.client.connect();
    vi.advanceTimersByTime(500);
    t.client.close();
    vi.advanceTimersByTime(5000);
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    expect(t.links.some((s) => s.notice)).toBe(false);

    const u = rig();
    u.client.connect();
    vi.advanceTimersByTime(500);
    u.sockets[0].serverOpen();
    vi.advanceTimersByTime(5000);
    expect(u.links.some((s) => s.notice)).toBe(false);
  });

  test("close() e connect() na hora (troca de aba): o relógio de 1 s velho não acende a faixa antes da hora no socket novo", () => {
    const t = rig();
    t.client.connect();
    vi.advanceTimersByTime(600);
    t.client.close();
    t.client.connect(); // aba nova: o relógio recomeça
    vi.advanceTimersByTime(500); // o velho venceria aqui (1000 ms desde o primeiro connect)
    expect(linkBanner(t.client.link())).toBeNull();
    vi.advanceTimersByTime(500); // 1000 ms desde o segundo connect
    expect(linkBanner(t.client.link())?.text).toBe("Conectando…");
  });

  test("pending(): um quadro na fila da conexão também fica 'conectando' (bloqueado, faixa por demora ou tecla); desistir volta a parado", () => {
    const t = rig();
    t.client.pending(true); // entrou na fila
    expect(t.client.link()).toEqual({ phase: "connecting", tries: 0, notice: false });
    expect(t.client.hasSocket()).toBe(false);
    expect(inputBlocked(t.client.link())).toBe(true);
    vi.advanceTimersByTime(400);
    t.client.sendText("x"); // digitou no quadro que espera a vez
    expect(linkBanner(t.client.link())?.text).toBe("Conectando…");
    // A vaga chegou: o connect() continua o mesmo conectando.
    t.client.connect();
    expect(t.client.link().phase).toBe("connecting");
    t.sockets[0].serverOpen();
    expect(t.client.link().phase).toBe("up");

    const u = rig();
    u.client.pending(true);
    vi.advanceTimersByTime(600);
    u.client.pending(false); // a fila desistiu (quadro sem medida, página escondida)
    expect(u.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    vi.advanceTimersByTime(5000);
    expect(u.links.some((s) => s.notice)).toBe(false);
  });

  test("pending(): o relógio de 1 s conta da entrada na fila, não da abertura; e não mexe em quem já tem socket ou está fora do ar", () => {
    const t = rig();
    t.client.pending(true);
    vi.advanceTimersByTime(800);
    t.client.connect(); // 800 ms de espera na fila
    vi.advanceTimersByTime(199);
    expect(linkBanner(t.client.link())).toBeNull();
    vi.advanceTimersByTime(1);
    expect(linkBanner(t.client.link())?.text).toBe("Conectando…");

    const u = rig();
    u.client.connect();
    u.sockets[0].serverOpen();
    u.client.pending(true); // já no ar: nada
    u.client.pending(false);
    expect(u.client.link().phase).toBe("up");
    u.sockets[0].serverClose(); // fora do ar, tentativa agendada
    u.client.pending(true);
    expect(u.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
    u.client.pending(false);
    expect(u.client.link()).toEqual({ phase: "down", tries: 1, notice: false });
  });

  // --- stop(): fechar e esquecer a tentativa agendada, num passo só ---

  test("stop() fecha o socket e cancela a tentativa agendada; close() sozinho deixa a espera", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    t.sockets[0].serverClose(); // cai: tentativa agendada
    expect(t.client.retryPending()).toBe(true);
    t.client.stop();
    expect(t.client.retryPending()).toBe(false);
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    vi.advanceTimersByTime(60_000);
    expect(t.calls.retry).toBe(0);
    expect(t.sockets).toHaveLength(1);

    const u = rig();
    u.client.connect();
    u.sockets[0].serverOpen();
    u.client.stop(); // com socket aberto
    expect(u.sockets[0].closedWith).toBe(1000);
    expect(u.sockets[0].onclose).toBeNull();
    expect(u.client.hasSocket()).toBe(false);
    expect(u.calls.closed).toBe(0);

    const v = rig();
    v.client.scheduleRetry();
    v.client.close(); // a espera fica: quem fecha de propósito decide
    expect(v.client.retryPending()).toBe(true);
  });

  // --- open() que lança respeita canRetry (como toda perda) ---

  test("open que lança com a página escondida (canRetry falso): avisa, mas fica parado, sem tentativa agendada e sem faixa", () => {
    const t = rig({
      open: () => {
        throw new Error("URL inválida");
      },
    });
    t.flags.canRetry = false;
    expect(t.client.connect()).toBe(false);
    expect(t.calls.openError).toBe(1);
    expect(t.client.retryPending()).toBe(false);
    expect(t.client.link()).toEqual({ phase: "idle", tries: 0, notice: false });
    vi.advanceTimersByTime(60_000);
    expect(t.calls.retry).toBe(0);
  });

  // --- timers do socket antigo não mexem no novo (troca de aba) ---

  test("close() entre o ping e o prazo do pong, seguido de connect() na hora: o prazo velho não derruba o socket novo", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverOpen();
    vi.advanceTimersByTime(25_000); // ping: prazo do pong armado
    vi.advanceTimersByTime(5_000);
    t.client.close();
    t.client.connect(); // troca de aba
    t.sockets[1].serverOpen();
    vi.advanceTimersByTime(6_000); // o prazo velho venceria aqui
    expect(t.sockets[1].closedWith).toBeNull();
    expect(t.client.isOpen()).toBe(true);
    expect(t.client.link().phase).toBe("up");
    expect(t.calls.closed).toBe(0);
  });

  test("close() e connect() na hora: o ping velho não dispara no socket novo e a estabilidade velha não zera o recuo", () => {
    const t = rig();
    t.client.connect();
    t.sockets[0].serverClose(); // falha: recuo passa a 1
    vi.advanceTimersByTime(500);
    t.sockets[1].serverOpen(); // retry abriu
    expect(t.client.attempt()).toBe(1);
    vi.advanceTimersByTime(9_000); // faltou 1 s para zerar o recuo
    t.client.close();
    t.client.connect();
    t.sockets[2].serverOpen();
    vi.advanceTimersByTime(1_500); // o relógio velho zeraria aqui
    expect(t.client.attempt()).toBe(1);

    const u = rig();
    u.client.connect();
    u.sockets[0].serverOpen();
    vi.advanceTimersByTime(20_000);
    u.client.close();
    u.client.connect();
    u.sockets[1].serverOpen();
    vi.advanceTimersByTime(6_000); // o ping velho (25 s) cairia aqui
    expect(u.sockets[1].texts()).toEqual([]);
  });
});
