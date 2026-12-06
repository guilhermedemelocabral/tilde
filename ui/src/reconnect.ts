// Regras de reconexão, dimensões e fonte do terminal, e o cliente do socket de anexo que o terminal
// principal e os quadros do Mural usam (uma conexão só). Sem DOM: o WebSocket vem de quem chama
// (opts.open) e os timers são os globais, então o vitest roda tudo com um socket falso e relógio falso.
import { leaveScrollBeforePaste } from "./paste-scroll";

// Espera antes de reconectar: 0,5 / 1 / 2 / 4 / 5 s e depois 5 s.
const BACKOFF_MS = [500, 1000, 2000, 4000, 5000];

export function backoffDelay(attempt: number): number {
  const i = Math.min(Math.max(attempt, 0), BACKOFF_MS.length - 1);
  return BACKOFF_MS[i];
}

// Tempo com a conexão aberta até a espera zerar.
export const STABLE_MS = 10_000;
// Intervalo do ping e prazo para o pong.
export const PING_MS = 25_000;
export const PONG_TIMEOUT_MS = 10_000;
// Página escondida por este tempo: o WebSocket é fechado.
export const HIDDEN_CLOSE_MS = 30_000;

// cols/rows aceitos pelo motor: 1..1000.
export function clampDim(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.min(1000, Math.max(1, Math.floor(n)));
}

export function needsResize(last: { cols: number; rows: number } | null, cols: number, rows: number): boolean {
  return last === null || last.cols !== cols || last.rows !== rows;
}

export const FONT_DEFAULT = 14;
export const FONT_MIN = 10;
export const FONT_MAX = 24;

function clampFont(n: number): number {
  return Math.min(FONT_MAX, Math.max(FONT_MIN, n));
}

// Valor salvo em localStorage: ausente ou inválido vira o padrão.
export function parseFontSize(raw: string | null): number {
  if (raw === null) return FONT_DEFAULT;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return FONT_DEFAULT;
  return clampFont(n);
}

export function nextFontSize(current: number, delta: 1 | -1): number {
  return clampFont(current + delta);
}

// --- Estado da conexão e faixa "Reconectando…" (puros) ---

// idle: parado de propósito (sem aba, quadro desligado, página escondida): não há o que mostrar.
// connecting: uma conexão foi pedida e o socket ainda não abriu (primeira vez, troca de aba, volta da página
//   escondida, quadro na fila). A entrada já está bloqueada; a faixa vem por demora ou por tecla bloqueada.
// up: socket aberto. down: caiu ou não abriu, e uma nova tentativa está a caminho.
// gone: a sessão acabou (exit ou session_gone): não é queda, então não tem faixa.
export type LinkPhase = "idle" | "connecting" | "up" | "down" | "gone";

export interface LinkState {
  phase: LinkPhase;
  // Tentativa em curso depois de uma queda (1 na primeira queda). Zera ao abrir. É a conta da faixa; a
  // espera do recuo tem a própria (attempt, no cliente). Conectando pela primeira vez: 0.
  tries: number;
  // Conectando pela primeira vez: a faixa "Conectando…" já foi pedida (demora ou tecla bloqueada).
  notice: boolean;
}

export const LINK_IDLE: LinkState = { phase: "idle", tries: 0, notice: false };

// Depois deste tempo conectando pela primeira vez, a faixa "Conectando…" aparece sozinha. Antes disso uma
// conexão rápida não pisca a cada troca de aba; uma tecla bloqueada acende a faixa na hora.
export const CONNECTING_NOTICE_MS = 1000;

// connect: uma conexão foi pedida. open: o socket abriu. lost: caiu ou não abriu e vem outra tentativa.
// gone: exit ou session_gone. stop: fechado de propósito, ou caiu sem poder tentar de novo (página escondida).
// slow: conectando há CONNECTING_NOTICE_MS. blocked: uma tecla (ou colagem) foi recusada.
export type LinkEvent = "connect" | "open" | "lost" | "gone" | "stop" | "slow" | "blocked";

export function linkStep(s: LinkState, e: LinkEvent): LinkState {
  switch (e) {
    case "connect":
      // Sessão encerrada: as tentativas que o quadro ainda faz não mudam nada. Já conectando: o mesmo.
      if (s.phase === "gone" || s.phase === "connecting") return s;
      // Depois de uma queda a contagem segue, e a faixa "Reconectando…" não pisca.
      return { phase: "connecting", tries: s.phase === "down" ? s.tries : 0, notice: false };
    case "open":
      return { phase: "up", tries: 0, notice: false };
    case "lost":
      // Sessão encerrada: as tentativas que o quadro ainda faz não trazem a faixa de volta.
      if (s.phase === "gone") return s;
      return { phase: "down", tries: s.tries + 1, notice: false };
    case "gone":
      return { phase: "gone", tries: 0, notice: false };
    case "stop":
      return LINK_IDLE;
    case "slow":
    case "blocked":
      // Só a primeira conexão pede a faixa: depois de uma queda ela já está à vista.
      if (s.phase !== "connecting" || s.tries > 0 || s.notice) return s;
      return { ...s, notice: true };
  }
}

export const BLOCKED_NOTE = "o que você digitar agora não chega";
export const RECONNECTING_TEXT = "Reconectando…";
export const CONNECTING_TEXT = "Conectando…";
export const RECONNECTED_TEXT = "Conectado de novo.";
export const CONNECTED_TEXT = "Conectado.";

export interface LinkBanner {
  text: string; // "Reconectando…" ou "Conectando…"
  count: string; // "(tentativa n)": só para quem vê; o leitor de tela ouve o texto e o aviso. Vazio ao conectar.
  note: string; // a entrada está bloqueada
}

// A faixa existe com o socket fora do ar, e conectando pela primeira vez só depois de pedida.
export function linkBanner(s: LinkState): LinkBanner | null {
  if (s.phase === "down" || (s.phase === "connecting" && s.tries > 0)) {
    return { text: RECONNECTING_TEXT, count: `(tentativa ${Math.max(1, s.tries)})`, note: BLOCKED_NOTE };
  }
  if (s.phase === "connecting" && s.notice) return { text: CONNECTING_TEXT, count: "", note: BLOCKED_NOTE };
  return null;
}

// Conectando ou fora do ar a entrada é bloqueada (nada é enviado), desde o começo, com ou sem faixa à vista.
export function inputBlocked(s: LinkState): boolean {
  return s.phase === "down" || s.phase === "connecting";
}

// O que anunciar ao leitor de tela quando o socket abre e havia uma faixa à vista (prev): uma vez. Faixa que
// saiu por outro motivo (parou, sessão acabou) não anuncia nada.
export function linkRecovered(prev: LinkBanner | null, s: LinkState): string | null {
  if (prev === null || s.phase !== "up") return null;
  return prev.text === RECONNECTING_TEXT ? RECONNECTED_TEXT : CONNECTED_TEXT;
}

// Quem anuncia a faixa ao leitor de tela. O terminal principal, sempre: é um só. Um quadro do Mural, só com o foco
// dentro dele: cada quadro tem a própria faixa, e com 4 quadros uma queda virava 4 "Reconectando…" seguidos de 4
// "Conectado de novo." (medido na Task 13). A faixa à vista é igual em todos; só o anúncio muda. Sem foco no
// Mural os quadros ficam calados; perder a rede até o motor ainda é anunciado pela faixa de erro da lista
// (#banner, role=alert), que o polling acende.
export type BannerPlace = "main" | "tile";

export function bannerSpeaks(place: BannerPlace, focused: boolean): boolean {
  return place === "main" || focused;
}

// Linha apagada no terminal com um texto do servidor: controles viram espaço.
export function dimLine(text: string): string {
  const clean = text.replace(/[\x00-\x1f\x7f]/g, " ");
  return `\x1b[2m${clean}\x1b[0m\r\n`;
}

// --- Cliente do socket de anexo ---

// readyState de um socket aberto (o global WebSocket pode não existir fora do navegador).
const WS_OPEN = 1;
const ENC = new TextEncoder();

export interface AttachSocketOpts {
  // Monta o socket (já com tamanho, protocolos e o preparo do terminal). null: não há o que abrir
  // (sem token: o diálogo de token cuida). Se lançar, conta como tentativa que falhou.
  open(): WebSocket | null;
  // Bytes do terminal; também recebe as linhas apagadas de writeDim.
  onData(bytes: Uint8Array): void;
  // exit ou session_gone: a sessão acabou.
  onGone(): void;
  // O que fazer com o socket depois do exit. É a diferença entre as duas telas:
  //  "stop"  (terminal principal): marca o fim, deixa o socket como está (o servidor o fecha) e nunca
  //          reconecta; a tela fecha a aba.
  //  "retry" (quadro do Mural): fecha o socket na hora e segue tentando pelo recuo. O quadro continua
  //          "ao vivo" até o mural tirá-lo da lista (dispose); se a sessão ainda existe, ele volta.
  exit: "stop" | "retry";
  // Pode agendar nova tentativa agora? (aba aberta e página visível; quadro ao vivo e página visível.)
  canRetry(): boolean;
  // A espera acabou: quem chama decide se conecta (evaluate) e chama connect().
  retry(): void;
  // Socket aberto (depois dos timers de ping e estabilidade).
  onOpen?(): void;
  // Chega mensagem (de qualquer tipo), antes de ser tratada.
  onMessage?(): void;
  // O socket acabou sem que quem chama pedisse (fechou, caiu pelo ping, ou exit com "retry").
  onClosed?(): void;
  // open() lançou: não foi possível abrir.
  onOpenError?(): void;
  // O estado da conexão mudou (só quando muda).
  onLink?(s: LinkState): void;
}

export interface AttachSocket {
  // Abre o socket. false se já há um, se open() devolveu null ou se lançou.
  connect(): boolean;
  // Fecha de propósito: sem handlers, código 1000, sem tentar de novo. A espera agendada fica
  // (clearRetry cuida dela); stop() faz os dois.
  close(): void;
  // close() e clearRetry() num passo: parar de vez (troca de aba, quadro desligado, página escondida).
  stop(): void;
  // Uma conexão é querida mas o socket ainda não existe (quadro esperando vaga na fila): fica "conectando",
  // com a entrada bloqueada e a faixa por demora ou tecla. false: desistiu (volta a parado).
  pending(on: boolean): void;
  // Fecha e tenta de novo (abertura travada, ping sem pong). Sem socket: nada.
  drop(): void;
  // Agenda a próxima tentativa pela espera atual (a espera cresce a cada uma). Uma por vez.
  scheduleRetry(): void;
  clearRetry(): void;
  retryPending(): boolean;
  hasSocket(): boolean;
  isOpen(): boolean;
  // Manda texto (bytes UTF-8) ou JSON. false: não enviou (socket fora do ar ou ainda abrindo): a entrada
  // fica bloqueada. Texto recusado enquanto conecta pela primeira vez acende a faixa na hora.
  sendText(s: string): boolean;
  sendJson(obj: unknown): boolean;
  // Linha apagada no terminal, pelo mesmo caminho da saída.
  writeDim(text: string): void;
  // Ping agora (a volta da página usa); sem pong em PONG_TIMEOUT_MS o socket cai e tenta de novo.
  ping(): void;
  // Índice da espera atual (0 = a próxima tentativa espera 0,5 s). setAttempt(0) recomeça o recuo.
  attempt(): number;
  setAttempt(n: number): void;
  link(): LinkState;
}

export function createAttachSocket(opts: AttachSocketOpts): AttachSocket {
  let ws: WebSocket | null = null;
  let attempt = 0;
  let link: LinkState = LINK_IDLE;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let stableTimer: ReturnType<typeof setTimeout> | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  function step(e: LinkEvent): void {
    const next = linkStep(link, e);
    if (next.phase === link.phase && next.tries === link.tries && next.notice === link.notice) return;
    link = next;
    opts.onLink?.(next);
  }

  function clearLinkTimers(): void {
    if (pingTimer !== null) clearInterval(pingTimer);
    if (pongTimer !== null) clearTimeout(pongTimer);
    if (stableTimer !== null) clearTimeout(stableTimer);
    pingTimer = pongTimer = stableTimer = null;
    clearNotice();
  }

  function clearNotice(): void {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = null;
  }

  // Conectando pela primeira vez: depois de CONNECTING_NOTICE_MS a faixa "Conectando…" aparece sozinha. O
  // relógio conta do primeiro pedido (a entrada na fila ou o connect), e não reinicia no connect().
  function startNotice(): void {
    if (noticeTimer !== null || link.phase !== "connecting" || link.tries > 0) return;
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      step("slow");
    }, CONNECTING_NOTICE_MS);
  }

  function clearRetry(): void {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  }

  // Agenda nova tentativa com a espera atual; cada tentativa alonga a próxima.
  function schedule(): void {
    if (retryTimer !== null) return;
    const delay = backoffDelay(attempt);
    attempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      opts.retry();
    }, delay);
  }

  function scheduleRetry(): void {
    if (retryTimer !== null) return;
    step("lost");
    schedule();
  }

  // Perdeu o socket sem querer: com tentativa possível, conta e agenda; sem (página escondida), para.
  function lose(): void {
    if (opts.canRetry()) scheduleRetry();
    else step("stop");
  }

  // Tira o socket atual: sem handlers, código 1000. Não mexe no estado nem na espera agendada.
  function detach(): void {
    const s = ws;
    ws = null;
    clearLinkTimers();
    if (!s) return;
    s.onopen = null;
    s.onmessage = null;
    s.onclose = null;
    s.onerror = null;
    try {
      s.close(1000);
    } catch {
      // Socket já fechado: nada a fazer.
    }
  }

  function sendText(s: string): boolean {
    if (!ws || ws.readyState !== WS_OPEN) {
      // Tecla, colagem ou tecla da barra recusada: com a conexão a caminho, a faixa avisa já.
      if (inputBlocked(link)) step("blocked");
      return false;
    }
    // A colagem leva antes o aviso que tira o tmux da rolagem do histórico (paste-scroll.ts).
    ws.send(ENC.encode(leaveScrollBeforePaste(s)));
    return true;
  }

  function sendJson(obj: unknown): boolean {
    if (!ws || ws.readyState !== WS_OPEN) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }

  function writeDim(text: string): void {
    opts.onData(ENC.encode(dimLine(text)));
  }

  function drop(): void {
    if (!ws) return;
    detach();
    opts.onClosed?.();
    lose();
  }

  function ping(): void {
    if (!ws || ws.readyState !== WS_OPEN) return;
    sendJson({ type: "ping" });
    if (pongTimer === null) {
      pongTimer = setTimeout(() => {
        pongTimer = null;
        drop();
      }, PONG_TIMEOUT_MS);
    }
  }

  function connect(): boolean {
    if (ws !== null) return false;
    let sock: WebSocket | null;
    try {
      sock = opts.open();
    } catch {
      opts.onOpenError?.();
      lose();
      return false;
    }
    if (sock === null) return false;
    sock.binaryType = "arraybuffer";
    ws = sock;
    step("connect");
    startNotice();
    // Exit com "stop": este socket não reconecta quando fechar.
    let gone = false;

    sock.onopen = () => {
      if (ws !== sock) return;
      clearNotice();
      step("open");
      // Conexão que fica aberta STABLE_MS zera a espera.
      stableTimer = setTimeout(() => {
        stableTimer = null;
        attempt = 0;
      }, STABLE_MS);
      pingTimer = setInterval(ping, PING_MS);
      opts.onOpen?.();
    };

    sock.onmessage = (ev: MessageEvent) => {
      if (ws !== sock) return;
      opts.onMessage?.();
      if (typeof ev.data === "string") {
        let m: { type?: string; code?: string; message?: string } | null;
        try {
          m = JSON.parse(ev.data) as typeof m;
        } catch {
          return;
        }
        if (m === null || typeof m !== "object") return;
        if (m.type === "pong") {
          if (pongTimer !== null) clearTimeout(pongTimer);
          pongTimer = null;
        } else if (m.type === "exit" || (m.type === "error" && m.code === "session_gone")) {
          step("gone");
          if (opts.exit === "retry") {
            detach();
            opts.onClosed?.();
            lose();
          } else {
            gone = true;
          }
          opts.onGone();
        } else if (m.type === "error") {
          writeDim(m.message ?? m.code ?? "erro no terminal");
        }
      } else if (ev.data instanceof ArrayBuffer) {
        opts.onData(new Uint8Array(ev.data));
      }
    };

    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      clearLinkTimers();
      opts.onClosed?.();
      if (gone) return;
      lose();
    };
    sock.onerror = () => {
      // O fechamento vem logo depois e trata a reconexão.
    };
    return true;
  }

  return {
    connect,
    close() {
      detach();
      step("stop");
    },
    stop() {
      detach();
      clearRetry();
      step("stop");
    },
    pending(on) {
      if (ws !== null) return;
      if (on) {
        if (link.phase !== "idle") return;
        step("connect");
        startNotice();
      } else if (link.phase === "connecting" && link.tries === 0) {
        clearNotice();
        step("stop");
      }
    },
    drop,
    scheduleRetry,
    clearRetry,
    retryPending: () => retryTimer !== null,
    hasSocket: () => ws !== null,
    isOpen: () => ws !== null && ws.readyState === WS_OPEN,
    sendText,
    sendJson,
    writeDim,
    ping,
    attempt: () => attempt,
    setAttempt(n) {
      attempt = n;
    },
    link: () => link,
  };
}
