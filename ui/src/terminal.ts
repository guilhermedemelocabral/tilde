// Terminal da aba ativa: um xterm e um WebSocket por vez (R32). Troca de aba fecha o socket,
// zera o terminal e anexa a outra sessão. O socket é o cliente compartilhado de reconnect.ts
// (reconecta com espera crescente, ping); aqui ficam o terminal, o tamanho e a página escondida
// (fecha o socket depois de 30 s). Conectando ou fora do ar, a digitação não é enviada e a faixa avisa
// ("Conectando…" por demora ou na primeira tecla recusada, "Reconectando…" depois de uma queda).
import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { attachProtocols, attachUrl, type Session, type WorkspaceView } from "./api";
import { h } from "./dom";
import { machineIssue, offlineText } from "./forms";
import { focusMenu, type Layout } from "./layout";
import { mountKeybar, type Keybar } from "./keybar";
import { createLinkBanner } from "./link-banner";
import { clampDim, createAttachSocket, HIDDEN_CLOSE_MS, nextFontSize, needsResize, parseFontSize } from "./reconnect";
import type { Tab } from "./state";
import { currentTermTheme, MIN_CONTRAST, trackTerm } from "./term-theme";
import { afterKeyCopy, wireTermCopy } from "./term-clipboard";
import { openCopyPanel, type CopyPanel } from "./copy-panel";
import { createCopyRefresh } from "./copy-refresh";
import { pickImages, sendImages, wireImagePaste, type ImageTarget } from "./term-image";
import { EXIT_DESCRIPTION, termKeyAction } from "./term-keys";
import { createImeEnter, watchImeEnter } from "./ime-enter";
import { wireTermLinks } from "./term-links";
import { pasteFromDevice } from "./term-paste";
import { cellAt, stepsFromDrag, wheelSeq } from "./touchscroll";
import { findSession, tabInfo, terminalLabel } from "./view";

export interface TerminalPaneOpts {
  layout: Layout;
  // Onde a fonte escolhida fica salva (localStorage, ou memória se ele não estiver acessível).
  storage: Storage;
  // A sessão acabou (exit ou session_gone): a tela fecha a aba e atualiza a lista.
  onGone(t: Tab): void;
  // Sessão interrompida: a tela abre o diálogo Reabrir / Arquivar / Cancelar.
  onInterrupted(view: WorkspaceView, s: Session): void;
  // Reconectar ou confiar na máquina quando o terminal mostra a faixa de máquina fora do ar.
  onReconnect?(alias: string): void;
  onTrust?(alias: string): void;
  // Barra de harness: vira o primeiro filho de .term-wrap, em cima da tela.
  bar?: HTMLElement;
}

export interface TerminalPane {
  // Chamado a cada pintura: troca de aba, estado da sessão e lista nova.
  sync(active: Tab | null, views: WorkspaceView[]): void;
  // Recalcula cols/rows (menu lateral abriu ou fechou).
  refit(): void;
  // Digita texto na sessão aberta e devolve o foco ao terminal. false se o socket não está aberto.
  send(text: string): boolean;
  // Foco no terminal, se ele já foi aberto (o chip da barra de harness sumiu com o foco nele).
  focus(): void;
  // Reaplica o tamanho de letra salvo em storage (mudado em ⚙ › Tela).
  reloadFont(): void;
  // Derruba o socket da aba atual, zera o recuo e reconecta se ela pertencer à máquina pedida.
  reconnectAlias(alias: string): void;
}

const FONT_KEY = "pier.fontSize";
export const FONT_FAMILY = 'ui-monospace, "Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace';
function sameTab(a: Tab | null, b: Tab | null): boolean {
  if (a === null || b === null) return a === b;
  return a.wsId === b.wsId && a.sid === b.sid;
}

function visible(): boolean {
  return document.visibilityState === "visible";
}

export function createTerminalPane(opts: TerminalPaneOpts): TerminalPane {
  const { layout } = opts;

  let fontSize = parseFontSize(readFont(opts.storage));
  const term = new Terminal({
    scrollback: 10000,
    fontFamily: FONT_FAMILY,
    fontSize,
    theme: currentTermTheme(),
    minimumContrastRatio: MIN_CONTRAST,
  });
  trackTerm(term); // o terminal principal vive a página inteira: nunca sai do registro
  const fit = new FitAddon();
  term.loadAddon(fit);

  const screen = h("div", { cls: "term-screen" });
  // Faixa "Reconectando…": cobre o topo da tela do terminal enquanto o socket está fora do ar.
  const banner = createLinkBanner("main");
  screen.append(banner.el);
  const msgText = h("span", { cls: "term-msg-text", attrs: { role: "status" } });
  let msgRun: (() => void) | null = null;
  const msgBtn = h("button", {
    cls: "btn small term-msg-btn",
    attrs: { type: "button" },
    on: { click: () => msgRun?.() },
  });
  msgBtn.hidden = true;
  const msg = h("div", { cls: "term-msg msg danger strip" }, msgText, msgBtn);
  msg.hidden = true;
  const wrap = h("div", { cls: "term-wrap" }, opts.bar ?? null, screen, msg);
  wrap.hidden = true;
  layout.main.append(wrap);
  layout.keybar.hidden = true;

  let opened = false;
  let tab: Tab | null = null;
  let lastViews: WorkspaceView[] = [];
  let lastSize: { cols: number; rows: number } | null = null;
  // Aba do socket atual: quem recebe o exit (o socket de outra aba já foi fechado na troca).
  let connectedTab: Tab | null = null;
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  let hiddenAt: number | null = null;
  let fitTimer: ReturnType<typeof setTimeout> | null = null;
  let interruptedShown = false;

  const keybar: Keybar = mountKeybar(layout.keybar, {
    send: (data) => sendText(data),
    appCursor: () => term.modes.applicationCursorKeysMode,
    focus: () => {
      if (opened) term.focus();
    },
    // Clipe: escolher imagem (no APK, a galeria) para a tarefa aberta.
    attach: () => {
      const t = imageTarget();
      if (t !== null) pickImages((files) => void sendImages(files, t));
    },
    // Colar: o texto da área de transferência do aparelho, digitado como colagem. Só na tarefa em que a tecla
    // foi tocada: a leitura (ou a caixa de colar) pode terminar depois de a pessoa trocar de aba.
    paste: () => {
      const owner = tab;
      void pasteFromDevice((text) => {
        if (!sameTab(tab, owner)) return;
        term.paste(text);
        term.focus();
      });
    },
    // Copiar: o painel com o texto e os links do que está na tela agora.
    copy: () => {
      if (!opened) return;
      const panel = openCopyPanel(screenRows(), term.cols);
      copyPanel = panel;
      copyRefresh.opened();
      panel.dialog.addEventListener("close", () => {
        if (copyPanel !== panel) return;
        copyPanel = null;
        copyRefresh.closed();
      });
    },
  });

  // O painel Copiar aberto. No celular ele tira o teclado da tela, o terminal cresce e o programa redesenha: o
  // painel lê a tela de novo enquanto esse redesenho chega (copy-refresh.ts).
  let copyPanel: CopyPanel | null = null;
  const copyRefresh = createCopyRefresh(() => performance.now());
  term.onResize(() => copyRefresh.resized());
  term.onRender(() => {
    if (copyPanel !== null && copyRefresh.rendered()) copyPanel.update(screenRows(), term.cols);
  });

  // O texto de cada fileira à vista no terminal.
  function screenRows(): string[] {
    const buf = term.buffer.active;
    const rows: string[] = [];
    for (let y = buf.viewportY; y < buf.viewportY + term.rows; y++) rows.push(buf.getLine(y)?.translateToString(true) ?? "");
    return rows;
  }

  // Destino de uma imagem colada ou escolhida: a tarefa da aba ativa. O caminho só é digitado se a aba ainda for
  // a mesma quando a imagem terminar de subir.
  function imageTarget(): ImageTarget | null {
    const owner = tab;
    if (owner === null) return null;
    return {
      wsId: owner.wsId,
      current: () => sameTab(tab, owner),
      paste: (text) => {
        if (!conn.isOpen()) return false;
        term.paste(text);
        term.focus();
        return true;
      },
    };
  }

  const ime = createImeEnter(
    () => performance.now(),
    () => void (term.textarea && (term.textarea.value = "")),
  );

  function ensureOpen(): void {
    if (opened) return;
    term.open(screen);
    opened = true;
    const ta = term.textarea;
    if (ta) {
      ta.id = "xterm-in-main";
      // Teclado do celular não deve corrigir nem colocar maiúscula no que é digitado no terminal.
      ta.setAttribute("autocorrect", "off");
      ta.setAttribute("autocapitalize", "off");
      ta.setAttribute("autocomplete", "off");
      ta.setAttribute("spellcheck", "false");
      // Quem usa leitor de tela ouve a saída do terminal junto com o campo (Tab e Esc vão para o programa).
      ta.setAttribute("aria-description", EXIT_DESCRIPTION);
      watchImeEnter(screen, ta, ime);
    }
    nameTerminal();
  }

  // O campo do xterm se chama "Terminal: <título da tarefa>" (o xterm põe "Terminal input", em inglês e igual
  // em todo terminal). O título muda quando o agente retitula a tarefa: refeito a cada pintura.
  let termName = "";
  function nameTerminal(): void {
    const ta = term.textarea;
    if (!ta || tab === null) return;
    const name = terminalLabel(tabInfo(lastViews, tab).title);
    if (name === termName && ta.getAttribute("aria-label") === name) return;
    termName = name;
    ta.setAttribute("aria-label", name);
  }

  // Digitação, colagem e teclas: sem socket aberto nada é enviado, e a recusa acende a faixa em cima do terminal
  // (o cliente sabe se está conectando ou fora do ar).
  function sendText(s: string): void {
    conn.sendText(s);
  }

  function setMsg(text: string, action?: { label: string; run: () => void }): void {
    if (msgText.textContent !== text) msgText.textContent = text;
    msgRun = action?.run ?? null;
    if (action) {
      if (msgBtn.textContent !== action.label) msgBtn.textContent = action.label;
      msgBtn.hidden = false;
    } else {
      msgBtn.hidden = true;
    }
    msg.hidden = text === "";
  }

  // Manda resize só com o socket aberto e só quando o tamanho mudou; lastSize segue o que foi enviado.
  // Em CONNECTING não marca nada: o onopen reenvia se o tamanho ainda for outro.
  function fitAndSend(): void {
    if (!opened || tab === null || wrap.hidden) return;
    fit.fit();
    if (!conn.isOpen()) return;
    const cols = clampDim(term.cols);
    const rows = clampDim(term.rows);
    if (!needsResize(lastSize, cols, rows)) return;
    conn.sendJson({ type: "resize", cols, rows });
    lastSize = { cols, rows };
  }

  function scheduleFit(): void {
    if (fitTimer !== null) clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      fitTimer = null;
      fitAndSend();
    }, 100);
  }

  // Monta o socket da aba atual (o cliente chama quando a sessão está viva e não há socket). null: sem
  // token, o diálogo de token cuida. Preparo do terminal: zera, mede e guarda o tamanho da URL.
  function openSocket(): WebSocket | null {
    const owner = tab;
    if (owner === null) return null;
    const protos = attachProtocols();
    if (protos === null) return null;
    ensureOpen();
    term.reset();
    fit.fit();
    const cols = clampDim(term.cols);
    const rows = clampDim(term.rows);
    lastSize = { cols, rows };
    connectedTab = owner;
    return new WebSocket(`${attachUrl(owner.wsId, owner.sid)}?cols=${cols}&rows=${rows}`, protos);
  }

  // O socket de anexo: fechar, reconectar com recuo, ping/pong e as mensagens (reconnect.ts). Exit: a aba
  // fecha e o socket não reconecta ("stop"); o do quadro do Mural segue tentando ("retry").
  const conn = createAttachSocket({
    exit: "stop",
    open: openSocket,
    onData: (bytes) => term.write(bytes),
    onGone: () => {
      if (connectedTab !== null) opts.onGone(connectedTab);
    },
    // Página escondida não reconecta; a volta da página reconecta na hora.
    canRetry: () => tab !== null && visible(),
    retry: () => {
      if (visible()) evaluate();
    },
    onOpen: () => {
      setMsg("");
      fitAndSend();
    },
    onOpenError: () => setMsg("Não foi possível abrir o terminal."),
    onLink: (s) => {
      // A barra de teclas também não envia nada enquanto a faixa está à vista: escurece e avisa o leitor de tela.
      if (banner.show(s)) layout.keybar.setAttribute("aria-disabled", "true");
      else layout.keybar.removeAttribute("aria-disabled");
    },
  });

  // Decide o que mostrar para a aba ativa e, se der, conecta.
  function evaluate(): void {
    if (tab === null) return;
    // Workspace com erro vem com sessions vazio: a checagem é pela view, antes da sessão.
    const view = lastViews.find((v) => v.workspace.id === tab?.wsId);
    if (view?.error) {
      // Só fecha se há socket: fechar de novo a cada pintura tiraria a faixa enquanto a espera corre.
      if (conn.hasSocket()) conn.close();
      const alias = view.workspace.alias;
      const issue = machineIssue(view.error);
      const action = issue.trust
        ? opts.onTrust
          ? { label: "Confiar…", run: () => opts.onTrust?.(alias) }
          : undefined
        : opts.onReconnect
          ? { label: "Reconectar", run: () => opts.onReconnect?.(alias) }
          : undefined;
      // O texto do menu, sem o código do motor; servidor novo aponta o Confiar… (forms.offlineText).
      setMsg(offlineText(alias, view.error), action);
      conn.scheduleRetry();
      return;
    }
    const found = findSession(lastViews, tab);
    if (!found) return;
    const s = found.view.sessions[found.index];

    if (s.state === "interrupted") {
      conn.stop();
      setMsg("");
      if (!interruptedShown) {
        interruptedShown = true;
        opts.onInterrupted(found.view, s);
      }
      return;
    }
    interruptedShown = false;
    setMsg("");
    if (conn.hasSocket() || conn.retryPending() || !visible()) return;
    conn.connect();
  }

  function switchTo(next: Tab | null): void {
    conn.stop();
    if (fitTimer !== null) clearTimeout(fitTimer);
    fitTimer = null;
    tab = next;
    conn.setAttempt(0);
    interruptedShown = false;
    lastSize = null;
    keybar.reset();
    setMsg("");
    if (next === null) {
      wrap.hidden = true;
      layout.keybar.hidden = true;
      return;
    }
    wrap.hidden = false;
    layout.keybar.hidden = false;
    ensureOpen();
    term.reset();
    fitAndSend();
    term.focus();
  }

  // O Enter do teclado virtual passa por ime-enter.ts antes de ir ao programa (vira Enter, e o apagar que o xterm
  // manda atrás dele é descartado).
  term.onData((d) => {
    const out = ime.data(d);
    if (out !== null) sendText(keybar.typed(out));
  });

  // Ctrl+Shift+M tira o foco do terminal (Tab, Shift+Tab e Esc vão para o programa, então sem isto o teclado
  // fica preso aqui). Vai para a linha atual do menu, ou para o ☰ com o menu fechado. Devolver false faz o
  // xterm não mandar o acorde ao pty; o preventDefault segura o atalho do Chrome (menu de perfis).
  // Ctrl+V e Ctrl+C (com seleção) devolvem false SEM preventDefault: o navegador cola ou copia, e o xterm trata
  // os eventos paste e copy.
  term.attachCustomKeyEventHandler((e) => {
    const act = termKeyAction(e, term.hasSelection());
    if (act === "pass") return true;
    if (act === "exit") {
      e.preventDefault();
      focusMenu(layout);
    }
    if (act === "copy") afterKeyCopy(term);
    return false;
  });
  // Arrastar com o mouse copia: o tmux seleciona e manda o texto como OSC 52.
  wireTermCopy(term, screen);
  // Ctrl+clique num endereço abre o navegador.
  wireTermLinks(term);
  // Ctrl+V com imagem: a imagem vai para a máquina da tarefa e o caminho é digitado.
  wireImagePaste(screen, imageTarget);

  // Ctrl+= e Ctrl+- mudam a fonte (10 a 24) e não chegam ao terminal nem ao zoom do navegador.
  wrap.addEventListener(
    "keydown",
    (e) => {
      if (!e.ctrlKey || tab === null) return;
      if (e.key === "=" || e.key === "+" || e.key === "-") {
        e.preventDefault();
        e.stopPropagation();
        setFont(nextFontSize(fontSize, e.key === "-" ? -1 : 1));
      }
    },
    { capture: true },
  );

  function setFont(size: number): void {
    if (size === fontSize) return;
    fontSize = size;
    term.options.fontSize = size;
    writeFont(opts.storage, size);
    fitAndSend();
  }

  // Rolagem por toque: com o app pedindo mouse, o arrasto vira roda do mouse (tmux rola o histórico).
  let touchY: number | null = null;
  let touchAcc = 0;
  screen.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) {
        touchY = null;
        return;
      }
      touchY = e.touches[0].clientY;
      touchAcc = 0;
    },
    { passive: true },
  );
  screen.addEventListener(
    "touchmove",
    (e) => {
      if (touchY === null || e.touches.length !== 1) return;
      if (!opened || term.modes.mouseTrackingMode === "none") return; // o xterm rola o próprio buffer
      e.preventDefault();
      const t = e.touches[0];
      touchAcc += t.clientY - touchY;
      touchY = t.clientY;
      const el = term.element;
      if (!el || term.rows <= 0) return;
      const box = el.getBoundingClientRect();
      const cellH = box.height / term.rows;
      const steps = stepsFromDrag(touchAcc, cellH);
      if (steps === 0) return;
      touchAcc -= steps * cellH;
      const { col, row } = cellAt(t.clientX, t.clientY, box, term.cols, term.rows);
      const dir = steps > 0 ? "up" : "down";
      for (let i = 0; i < Math.abs(steps); i++) sendText(wheelSeq(dir, col, row));
    },
    { passive: false },
  );
  const touchEnd = (): void => {
    touchY = null;
  };
  screen.addEventListener("touchend", touchEnd);
  screen.addEventListener("touchcancel", touchEnd);

  window.addEventListener("resize", scheduleFit);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(scheduleFit).observe(screen);

  // Escondida por 30 s: fecha o socket. Celular congela timers em segundo plano, então
  // a volta confere o relógio (hiddenAt): >= 30 s fecha e reanexa; menos, pinga na hora.
  document.addEventListener("visibilitychange", () => {
    if (visible()) {
      if (hiddenTimer !== null) clearTimeout(hiddenTimer);
      hiddenTimer = null;
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (away >= HIDDEN_CLOSE_MS) conn.stop();
      else conn.clearRetry();
      conn.ping();
      evaluate();
      return;
    }
    hiddenAt = Date.now();
    if (hiddenTimer !== null) clearTimeout(hiddenTimer);
    hiddenTimer = setTimeout(() => {
      hiddenTimer = null;
      if (!visible()) conn.stop();
    }, HIDDEN_CLOSE_MS);
  });

  return {
    sync(active, views) {
      lastViews = views;
      if (!sameTab(active, tab)) switchTo(active);
      nameTerminal();
      evaluate();
    },
    refit() {
      scheduleFit();
    },
    send(text) {
      if (!conn.sendText(text)) return false;
      if (opened) term.focus();
      return true;
    },
    focus() {
      if (opened && tab !== null) term.focus();
    },
    reloadFont() {
      const next = parseFontSize(readFont(opts.storage));
      if (next === fontSize) return;
      fontSize = next;
      term.options.fontSize = next;
      fitAndSend();
    },
    reconnectAlias(alias) {
      if (tab === null) return;
      const view = lastViews.find((v) => v.workspace.id === tab?.wsId);
      if (view?.workspace.alias !== alias) return;
      conn.stop();
      conn.setAttempt(0);
      evaluate();
    },
  };
}

// Letra salva do terminal principal (a mesma que ele usa, no mesmo storage). Os quadros partem dela.
export function savedFontSize(storage: Storage): number {
  return parseFontSize(readFont(storage));
}

function readFont(storage: Storage): string | null {
  try {
    return storage.getItem(FONT_KEY);
  } catch {
    return null;
  }
}

function writeFont(storage: Storage, size: number): void {
  try {
    storage.setItem(FONT_KEY, String(size));
  } catch {
    // Sem armazenamento: a fonte vale só nesta página.
  }
}
