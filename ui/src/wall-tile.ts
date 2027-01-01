// Terminal de um quadro do mural: um xterm do tamanho do próprio quadro, com a letra do terminal
// principal (desce até 11 px em quadro pequeno). O quadro calcula cols/rows pela sua caixa, anexa
// como cliente normal (sem ignoreSize) e manda resize quando muda de tamanho. Enquanto o Mural está
// em uso a sessão fica no tamanho do quadro (decisão do dono, 2026-11-02); quem usa a sessão depois
// retoma o tamanho. Quadro ampliado não anexa (wall.ts); ao voltar, o quadro reconecta pelo setLive.
// fitScale só protege o instante em que a sessão ainda está noutro tamanho. Sem FitAddon.
// O socket é o cliente compartilhado de reconnect.ts, com exit "retry": depois do exit o quadro fecha o
// socket e segue tentando pelo recuo até o mural tirá-lo (o terminal principal fecha a aba e não tenta).
// Conectando (inclusive na fila) ou fora do ar, a faixa cobre o topo do quadro e a digitação não é enviada.
// Não é testado direto (DOM + xterm); as regras do socket e da faixa estão em reconnect.test.ts.
import { Terminal } from "@xterm/xterm";
import { attachProtocols, attachQuery, attachUrl } from "./api";
import { h } from "./dom";
import { createLinkBanner } from "./link-banner";
import { createAttachSocket } from "./reconnect";
import type { Tab } from "./state";
import { FONT_FAMILY, savedFontSize } from "./terminal";
import { currentTermTheme, MIN_CONTRAST, trackTerm } from "./term-theme";
import { afterKeyCopy, wireTermCopy } from "./term-clipboard";
import { wireTermLinks } from "./term-links";
import { createImeEnter, watchImeEnter } from "./ime-enter";
import { wireImagePaste } from "./term-image";
import { appShortcut, EXIT_DESCRIPTION, termKeyAction, type AppShortcut } from "./term-keys";
import { terminalLabel } from "./view";
import {
  attemptAfterLive,
  canConnect,
  CellPx,
  ConnectQueue,
  fitScale,
  TILE_OPEN_DEADLINE_MS,
  TILE_PENDING_MAX_BYTES,
  TILE_SCROLLBACK,
  chooseTileFont,
  fitTileCells,
} from "./wall-fit";

export interface TileTermOpts {
  tab: Tab;
  queue: ConnectQueue;
  storage: Storage; // onde a letra base do terminal principal fica salva
  onGone(): void; // exit ou session_gone
  onShortcut?(sc: AppShortcut): void;
}

export interface TileTerm {
  el: HTMLElement; // div.tile-term; o mural move entre quadros sem reconectar
  setLive(on: boolean): void; // true: conecta pela fila e reconecta; false: fecha o socket
  reconnect(): void; // derruba o socket atual, zera o recuo e reconecta na hora
  rescale(): void;
  focus(): void;
  // Título da tarefa: o campo do xterm se chama "Terminal: <título>" para o leitor de tela.
  setLabel(title: string): void;
  dispose(): void;
}

// Espera antes de mandar o tamanho novo ao socket (arrastar a janela muda o tamanho várias vezes).
const SIZE_DEBOUNCE_MS = 100;
let tileInputSeq = 0;

function visible(): boolean {
  return document.visibilityState === "visible";
}

export function createTileTerm(opts: TileTermOpts): TileTerm {
  const { tab, queue } = opts;

  // Sem medida ainda (0) o terminal não conecta: fit() mede a caixa do quadro antes.
  // Quadro escondido (zoom, outra aba) não zera: mantém o último tamanho.
  let cols = 0;
  let rows = 0;
  let live = false;
  let disposed = false;

  const xtermBox = h("div", { cls: "tile-xterm" });
  xtermBox.style.transformOrigin = "0 0";
  // Skeleton discreto enquanto o primeiro byte do PTY não chega (sem aria-live por quadro para não inundar leitores).
  const loadingEl = h(
    "div",
    { cls: "tile-loading" },
    h(
      "div",
      { cls: "tile-skel", attrs: { "aria-hidden": "true" } },
      h("span", { cls: "tile-skel-line w-60" }),
      h("span", { cls: "tile-skel-line w-85" }),
      h("span", { cls: "tile-skel-line w-45" }),
    ),
    h("span", { cls: "tile-loading-label", text: "Conectando…" }),
  );
  // Faixa "Reconectando…": fora da caixa escalada do xterm, cobre o topo do quadro.
  const banner = createLinkBanner("tile");
  const el = h("div", { cls: "tile-term" }, xtermBox, loadingEl, banner.el);
  el.style.overflow = "hidden";

  // Só o quadro com o foco anuncia a faixa (reconnect.bannerSpeaks); os outros a mostram calados. A conta é refeita
  // a cada foco que entra ou sai em qualquer lugar da página (o foco sai do quadro para o menu sem passar por ele);
  // no focusout o foco ainda não chegou ao próximo, e com ele solto no body não vem focusin depois.
  const speak = (): void => {
    const tile = el.closest(".tile");
    const a = document.activeElement;
    banner.setFocused(tile !== null && a !== null && tile.contains(a));
  };
  const speakLater = (): void => void setTimeout(speak, 0);
  speak();
  document.addEventListener("focusin", speak);
  document.addEventListener("focusout", speakLater);

  // Tamanho inicial só para o xterm montar; fit() troca pelo do quadro antes de anexar.
  const term = new Terminal({
    cols: 80,
    rows: 24,
    fontFamily: FONT_FAMILY,
    fontSize: savedFontSize(opts.storage),
    scrollback: TILE_SCROLLBACK,
    theme: currentTermTheme(),
    minimumContrastRatio: MIN_CONTRAST,
  });
  const untrack = trackTerm(term);

  let opened = false;
  let sentCols = 0; // tamanho mandado na URL do socket atual
  let sentRows = 0;
  let queued = false;
  let cancelQueued: (() => void) | null = null;
  let slotDone: (() => void) | null = null; // libera a vaga da fila do socket atual
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  // Bytes recebidos antes do xterm abrir: guardados e escritos, em ordem, na abertura.
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;

  // Quando el ganha tamanho (entra no documento) abre o xterm, se o socket já estiver ativo.
  // Quadro que mudou de tamanho: mede de novo, manda resize se cols/rows mudaram e escala.
  const ro = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => {
        if (live) ensureOpen();
        fit();
        if (live) evaluate();
        rescale();
      })
    : null;
  ro?.observe(el);

  function rescale(): void {
    const screen = el.querySelector<HTMLElement>(".xterm-screen");
    if (!screen) return;
    const s = fitScale(screen.offsetWidth, screen.offsetHeight, el.clientWidth, el.clientHeight);
    xtermBox.style.transform = `scale(${s})`;
  }

  // Célula em px CSS na letra atual: a medida do serviço de caracteres do xterm (mede por letra e não
  // depende das colunas). null enquanto o serviço não mediu (antes de abrir).
  function serviceCell(): CellPx | null {
    try {
      type Core = { _charSizeService?: { hasValidSize: boolean; width: number; height: number } };
      const cs = (term as unknown as { _core?: Core })._core?._charSizeService;
      if (cs && cs.hasValidSize && cs.width > 0 && cs.height > 0) return { w: cs.width, h: cs.height };
    } catch {
      // Serviço indisponível: vale a sonda.
    }
    return null;
  }

  // Célula na letra atual do xterm. Sem serviço (antes de abrir), mede um texto de 100 px na família
  // do terminal e escala pela letra (aproximação linear, só até o primeiro desenho).
  function cellPx(): CellPx {
    const svc = serviceCell();
    if (svc) return svc;
    const font = term.options.fontSize ?? savedFontSize(opts.storage);
    const probe = h("span", { text: "MMMMMMMMMM" });
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:100px ${FONT_FAMILY}`;
    document.body.append(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    return { w: (r.width / 10 / 100) * font, h: (r.height / 100) * font };
  }

  // Caixa do quadro, letra base, dpr e origem da medida. Igual à última: fit() não faz nada.
  // A origem entra na chave: a sonda (antes de abrir) não vale depois que o xterm mede.
  let fitKey = "";

  // Mede a caixa e aplica letra, colunas e linhas. Sem caixa (escondido ou fora do documento) não mexe.
  // Ordem: escolhe a letra pela largura; põe a letra no xterm (ele mede de novo); mede a célula
  // NESSA letra e só então calcula colunas e linhas. A altura não é linear na letra.
  function fit(): void {
    if (disposed) return;
    const w = el.clientWidth;
    const hgt = el.clientHeight;
    if (!(w > 0) || !(hgt > 0)) return;
    const base = savedFontSize(opts.storage);
    // dpr entra na chave: mudar de monitor mantém a caixa em CSS px e muda a linha do renderer.
    const dpr = window.devicePixelRatio;
    const key = `${w}x${hgt}@${base}@${dpr}@${serviceCell() ? "svc" : "probe"}`;
    if (key === fitKey) return;
    fitKey = key;
    const cur = term.options.fontSize ?? base;
    const font = chooseTileFont(w, base, cellPx().w / cur);
    if (term.options.fontSize !== font) term.options.fontSize = font;
    const g = fitTileCells(w, hgt, cellPx(), dpr);
    if (g.cols === cols && g.rows === rows) return;
    cols = g.cols;
    rows = g.rows;
    term.resize(cols, rows);
    scheduleSize();
  }

  // Manda o tamanho atual ao socket aberto, só se mudou desde o último envio.
  function sendSize(): void {
    if (!conn.isOpen() || !canConnect(cols, rows)) return;
    if (cols === sentCols && rows === sentRows) return;
    conn.sendJson({ type: "resize", cols, rows });
    sentCols = cols;
    sentRows = rows;
  }

  // Arrastar a janela muda o tamanho a cada quadro: o envio espera SIZE_DEBOUNCE_MS, para não
  // mandar um resize (e um SIGWINCH para o programa) por quadro intermediário.
  let sizeTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleSize(): void {
    cancelSize();
    sizeTimer = setTimeout(() => {
      sizeTimer = null;
      sendSize();
    }, SIZE_DEBOUNCE_MS);
  }
  function cancelSize(): void {
    if (sizeTimer !== null) clearTimeout(sizeTimer);
    sizeTimer = null;
  }

  // Nome do campo do xterm, guardado: o título chega antes ou depois de o xterm abrir.
  let label = "";
  function nameTerminal(): void {
    if (opened && label !== "") term.textarea?.setAttribute("aria-label", label);
  }

  const ime = createImeEnter(
    () => performance.now(),
    () => void (term.textarea && (term.textarea.value = "")),
  );

  function ensureOpen(): void {
    if (opened || !el.isConnected) return;
    term.open(xtermBox);
    opened = true;
    const ta = term.textarea;
    if (ta) {
      ta.id = `xterm-in-tile-${++tileInputSeq}`;
      ta.setAttribute("autocorrect", "off");
      ta.setAttribute("autocapitalize", "off");
      ta.setAttribute("autocomplete", "off");
      ta.setAttribute("spellcheck", "false");
      ta.setAttribute("aria-description", EXIT_DESCRIPTION);
      watchImeEnter(xtermBox, ta, ime);
    }
    nameTerminal();
    // Tela do xterm muda de tamanho depois (renderer pausado): o rescale acompanha.
    const screen = el.querySelector<HTMLElement>(".xterm-screen");
    if (screen) ro?.observe(screen);
    rescale();
    for (const b of pending) term.write(b);
    pending = [];
    pendingBytes = 0;
  }

  let gotBytes = false;
  const setLoading = (on: boolean): void => {
    loadingEl.classList.toggle("is-ready", !on);
    loadingEl.setAttribute("aria-hidden", String(!on));
  };

  // Escreve no xterm, ou guarda até ele abrir.
  function writeOut(bytes: Uint8Array): void {
    if (!gotBytes && bytes.length > 0) {
      gotBytes = true;
      setLoading(false);
    }
    if (opened) {
      term.write(bytes);
      return;
    }
    pending.push(bytes);
    pendingBytes += bytes.length;
    while (pendingBytes > TILE_PENDING_MAX_BYTES && pending.length > 1) {
      const old = pending.shift();
      if (old) pendingBytes -= old.length;
    }
  }

  function clearConnectTimer(): void {
    if (connectTimer !== null) clearTimeout(connectTimer);
    connectTimer = null;
  }

  // Devolve a vaga da fila: primeira mensagem do anexo (o motor já discou o SSH), queda ou
  // prazo. Chamada repetida não faz nada: slotDone vira null na primeira vez.
  function releaseSlot(): void {
    clearConnectTimer();
    const d = slotDone;
    slotDone = null;
    if (d) d();
  }

  function cancelQueue(): void {
    if (queued && cancelQueued) cancelQueued();
    if (queued) conn.pending(false);
    queued = false;
    cancelQueued = null;
  }

  // Para de vez (sem tentar de novo, sem espera agendada) e devolve a vaga.
  function stopSocket(): void {
    cancelSize();
    conn.stop();
    releaseSlot();
  }

  // Monta o socket com o tamanho atual (o cliente chama, pela fila, que já tem uma vaga). null: sem token,
  // o diálogo de token cuida disso.
  function makeSocket(): WebSocket | null {
    const protos = attachProtocols();
    if (protos === null) return null;
    pending = [];
    pendingBytes = 0;
    gotBytes = false;
    setLoading(true);
    ensureOpen();
    term.reset();
    sentCols = cols;
    sentRows = rows;
    return new WebSocket(`${attachUrl(tab.wsId, tab.sid)}${attachQuery(cols, rows, false)}`, protos);
  }

  // O socket de anexo: fechar, reconectar com recuo, ping/pong e as mensagens (reconnect.ts). Exit: o quadro
  // fecha o socket e segue tentando ("retry"), e o mural diz pelo onGone se a sessão ainda existe.
  const conn = createAttachSocket({
    exit: "retry",
    open: makeSocket,
    onData: writeOut,
    onGone: () => opts.onGone(),
    // Página escondida não é tratada aqui: o mural (wall.ts) decide quando fechar e religar.
    canRetry: () => live && visible(),
    retry: evaluate,
    onOpen: () => {
      // A vaga só sai na primeira mensagem (onMessage), não aqui. Tamanho que mudou enquanto conectava:
      // manda o atual já, sem esperar o debounce.
      cancelSize();
      sendSize();
    },
    // Primeira mensagem: o motor já discou o SSH, então a vaga pode ir para o próximo.
    onMessage: releaseSlot,
    onClosed: () => {
      cancelSize();
      releaseSlot();
      setLoading(false);
    },
    onLink: (s) => banner.show(s),
  });

  // Abre o socket pela vaga que a fila deu. Sem socket (sem token, ou a abertura falhou), a vaga volta já.
  function openSocket(done: () => void): void {
    if (!conn.connect()) {
      done();
      conn.pending(false);
      return;
    }
    slotDone = done;
    // Sem primeira mensagem em TILE_OPEN_DEADLINE_MS, o socket é descartado: não pode segurar a vaga.
    connectTimer = setTimeout(() => {
      connectTimer = null;
      conn.drop();
    }, TILE_OPEN_DEADLINE_MS);
  }

  function requestConnect(): void {
    if (queued || conn.hasSocket()) return;
    queued = true;
    // Esperando vaga: já está "conectando" (entrada bloqueada, faixa por demora ou tecla).
    conn.pending(true);
    let started = false;
    const cancel = queue.push((done) => {
      started = true;
      queued = false;
      cancelQueued = null;
      if (disposed || !live || conn.hasSocket() || !canConnect(cols, rows) || !visible()) {
        done();
        conn.pending(false);
        return;
      }
      openSocket(done);
    });
    // Só guarda o cancelamento se a tarefa ainda está na fila (não rodou dentro do push).
    if (!started) cancelQueued = cancel;
  }

  // Decide o que mostrar e, se der, conecta pela fila.
  function evaluate(): void {
    if (disposed || !live) return;
    // Abre antes de medir: a medida usa a célula do xterm já desenhada, não a da sonda.
    ensureOpen();
    fit();
    // Sem medida ainda (quadro fora do documento): não anexa. A medida chega pelo ResizeObserver.
    if (!canConnect(cols, rows)) return;
    if (!visible() || conn.hasSocket() || queued || conn.retryPending()) return;
    requestConnect();
  }

  // Fora do ar nada é enviado; a faixa do quadro avisa.
  // O Enter do teclado virtual passa por ime-enter.ts, como no terminal principal.
  term.onData((d) => {
    const out = ime.data(d);
    if (out !== null) conn.sendText(out);
  });

  // Ctrl+Shift+M tira o foco do terminal e o leva ao quadro (Enter no quadro volta ao terminal). O xterm não
  // manda o acorde ao pty; o preventDefault segura o atalho do Chrome (menu de perfis).
  // Ctrl+V cola e Ctrl+C com seleção copia, como no terminal principal (term-clipboard.ts).
  term.attachCustomKeyEventHandler((e) => {
    const sc = appShortcut(e);
    if (sc !== null) {
      if (e.type === "keydown") {
        e.preventDefault();
        opts.onShortcut?.(sc);
      }
      return false;
    }
    const act = termKeyAction(e, term.hasSelection());
    if (act === "pass") return true;
    if (act === "exit") {
      e.preventDefault();
      el.closest<HTMLElement>("[data-tile]")?.focus();
    }
    if (act === "copy") afterKeyCopy(term);
    return false;
  });
  wireTermCopy(term, el);
  wireTermLinks(term);
  // Ctrl+V com imagem, como no terminal principal: a imagem vai para a máquina da tarefa do quadro.
  wireImagePaste(el, () =>
    disposed
      ? null
      : {
          wsId: tab.wsId,
          current: () => !disposed,
          paste: (text) => {
            if (!conn.isOpen()) return false;
            term.paste(text);
            return true;
          },
        },
  );

  // Página escondida: o mural decide quando fechar e religar. Este terminal só não abre socket novo
  // (nem agenda tentativa) enquanto visible() for falso.

  return {
    el,
    setLive(on) {
      if (disposed) return;
      conn.setAttempt(attemptAfterLive(conn.attempt(), live, on));
      live = on;
      if (!on) {
        cancelQueue();
        stopSocket();
        return;
      }
      evaluate();
    },
    reconnect() {
      if (disposed || !live) return;
      cancelQueue();
      stopSocket();
      conn.setAttempt(0);
      evaluate();
    },
    rescale,
    focus() {
      if (opened) term.focus();
    },
    setLabel(title) {
      const next = terminalLabel(title);
      if (next === label) return;
      label = next;
      nameTerminal();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      live = false;
      cancelQueue();
      stopSocket();
      ro?.disconnect();
      document.removeEventListener("focusin", speak);
      document.removeEventListener("focusout", speakLater);
      untrack();
      term.dispose();
      el.remove();
    },
  };
}
