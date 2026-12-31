// Terminal da aba ativa com pool keep-warm (term-pool.ts): até MAX_WARM_TABS abas abertas
// permanecem montadas em .term-slot com xterm e WebSocket ativos, trocando em 0 ms sem flash
// nem perda de scroll. Ao abrir o Mural (active === null) ou com a página escondida por 30 s,
// os sockets são fechados (sem duplicar anexos tmux nem esgotar MaxAttaches); o buffer fica
// preservado até reconectar.
import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { attachProtocols, attachUrl, type Machine, type Session, type WorkspaceView } from "./api";
import { h } from "./dom";
import { machineIssue, offlineText } from "./forms";
import { focusMenu, type Layout } from "./layout";
import { mountKeybar, type Keybar } from "./keybar";
import { createLinkBanner } from "./link-banner";
import {
  clampDim,
  createAttachSocket,
  HIDDEN_CLOSE_MS,
  LINK_IDLE,
  nextFontSize,
  needsResize,
  parseFontSize,
  type AttachSocket,
  type LinkState,
} from "./reconnect";
import { externalAlias, isExternalTab, type Tab } from "./state";
import { currentTermTheme, MIN_CONTRAST, trackTerm } from "./term-theme";
import { afterKeyCopy, wireTermCopy } from "./term-clipboard";
import { openCopyPanel, type CopyPanel } from "./copy-panel";
import { createCopyRefresh } from "./copy-refresh";
import { pickImages, sendImages, wireImagePaste, type ImageTarget } from "./term-image";
import { appShortcut, EXIT_DESCRIPTION, termKeyAction, type AppShortcut } from "./term-keys";
import { evictKeys, MAX_WARM_TABS, safeIdFor, tabKey, touchKey } from "./term-pool";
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
  // Atalho global pressionado com foco dentro do terminal.
  onShortcut?(sc: AppShortcut): void;
  // Barra de harness: vira o primeiro filho de .term-wrap, em cima da tela.
  bar?: HTMLElement;
}

export interface TerminalSyncOpts {
  // Quando o Mural está aberto (mesmo com um quadro ampliado), fecha os sockets dos demais slots.
  singleSocket?: boolean;
}

export interface TerminalPane {
  // Chamado a cada pintura: troca de aba, estado da sessão, lista nova e máquinas.
  sync(active: Tab | null, views: WorkspaceView[], machines?: Machine[], opts?: TerminalSyncOpts): void;
  // Descarta imediatamente slots cujas abas foram fechadas ou podadas.
  retain(tabs: Tab[]): void;
  // Recalcula cols/rows (menu lateral abriu ou fechou).
  refit(): void;
  // Digita texto na sessão aberta e devolve o foco ao terminal. false se o socket não está aberto.
  send(text: string): boolean;
  // Foco no terminal, se ele já foi aberto (o chip da barra de harness sumiu com o foco nele).
  focus(): void;
  // Reaplica o tamanho de letra salvo em storage (mudado em ⚙ › Tela).
  reloadFont(): void;
  // Derruba o socket dos slots pertencentes à máquina pedida, zera o recuo e reconecta.
  reconnectAlias(alias: string): void;
}

interface PaneSlot {
  key: string;
  tab: Tab;
  el: HTMLElement;
  term: Terminal;
  fit: FitAddon;
  conn: AttachSocket;
  untrack: () => void;
  ime: ReturnType<typeof createImeEnter>;
  opened: boolean;
  lastSize: { cols: number; rows: number } | null;
  termName: string;
  interruptedShown: boolean;
  linkState: LinkState;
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
  const screen = h("div", { cls: "term-screen" });
  // Faixa "Reconectando…": cobre o topo da tela do terminal enquanto o socket ativo está fora do ar.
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

  const slots = new Map<string, PaneSlot>();
  let lru: string[] = [];
  let tab: Tab | null = null;
  let lastViews: WorkspaceView[] = [];
  let lastMachines: Machine[] = [];
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  let hiddenAt: number | null = null;
  let fitTimer: ReturnType<typeof setTimeout> | null = null;

  function currentSlot(): PaneSlot | null {
    return tab === null ? null : (slots.get(tabKey(tab)) ?? null);
  }

  function applyBanner(s: LinkState): void {
    if (banner.show(s)) layout.keybar.setAttribute("aria-disabled", "true");
    else layout.keybar.removeAttribute("aria-disabled");
  }

  // O painel Copiar aberto. No celular ele tira o teclado da tela, o terminal cresce e o programa redesenha.
  let copyPanel: CopyPanel | null = null;
  const copyRefresh = createCopyRefresh(() => performance.now());

  function screenRows(slot: PaneSlot | null = currentSlot()): string[] {
    if (!slot) return [];
    const buf = slot.term.buffer.active;
    const rows: string[] = [];
    for (let y = buf.viewportY; y < buf.viewportY + slot.term.rows; y++) {
      rows.push(buf.getLine(y)?.translateToString(true) ?? "");
    }
    return rows;
  }

  function imageTargetFor(slot: PaneSlot): ImageTarget | null {
    if (isExternalTab(slot.tab)) return null;
    const owner = slot.tab;
    return {
      wsId: owner.wsId,
      current: () => sameTab(tab, owner) && slots.get(slot.key) === slot,
      paste: (text) => {
        if (!slot.conn.isOpen()) return false;
        slot.term.paste(text);
        slot.term.focus();
        return true;
      },
    };
  }

  function imageTarget(): ImageTarget | null {
    const slot = currentSlot();
    return slot ? imageTargetFor(slot) : null;
  }

  const keybar: Keybar = mountKeybar(layout.keybar, {
    send: (data) => sendText(data),
    appCursor: () => currentSlot()?.term.modes.applicationCursorKeysMode ?? false,
    focus: () => {
      const slot = currentSlot();
      if (slot?.opened) slot.term.focus();
    },
    attach: () => {
      const t = imageTarget();
      if (t !== null) pickImages((files) => void sendImages(files, t));
    },
    paste: () => {
      const owner = tab;
      void pasteFromDevice((text) => {
        if (!sameTab(tab, owner)) return;
        const slot = currentSlot();
        if (!slot) return;
        slot.term.paste(text);
        slot.term.focus();
      });
    },
    copy: () => {
      const slot = currentSlot();
      if (!slot?.opened) return;
      const panel = openCopyPanel(screenRows(slot), slot.term.cols);
      copyPanel = panel;
      copyRefresh.opened();
      panel.dialog.addEventListener("close", () => {
        if (copyPanel !== panel) return;
        copyPanel = null;
        copyRefresh.closed();
      });
    },
  });

  function sendText(s: string): void {
    currentSlot()?.conn.sendText(s);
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

  function ensureOpen(slot: PaneSlot): void {
    if (slot.opened) return;
    slot.term.open(slot.el);
    slot.opened = true;
    const ta = slot.term.textarea;
    if (ta) {
      ta.id = `xterm-in-${safeIdFor(slot.key)}`;
      ta.setAttribute("autocorrect", "off");
      ta.setAttribute("autocapitalize", "off");
      ta.setAttribute("autocomplete", "off");
      ta.setAttribute("spellcheck", "false");
      ta.setAttribute("aria-description", EXIT_DESCRIPTION);
      watchImeEnter(slot.el, ta, slot.ime);
    }
    nameTerminal(slot);
  }

  function nameTerminal(slot: PaneSlot | null = currentSlot()): void {
    if (!slot) return;
    const ta = slot.term.textarea;
    if (!ta) return;
    const name = terminalLabel(tabInfo(lastViews, slot.tab, lastMachines).title);
    if (name === slot.termName && ta.getAttribute("aria-label") === name) return;
    slot.termName = name;
    ta.setAttribute("aria-label", name);
  }

  function fitAndSend(slot: PaneSlot | null = currentSlot()): void {
    if (!slot || !slot.opened || slot.el.hidden || wrap.hidden) return;
    slot.fit.fit();
    if (!slot.conn.isOpen()) return;
    const cols = clampDim(slot.term.cols);
    const rows = clampDim(slot.term.rows);
    if (!needsResize(slot.lastSize, cols, rows)) return;
    slot.conn.sendJson({ type: "resize", cols, rows });
    slot.lastSize = { cols, rows };
  }

  function scheduleFit(): void {
    if (fitTimer !== null) clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      fitTimer = null;
      fitAndSend();
    }, 100);
  }

  function disposeSlot(key: string): void {
    const slot = slots.get(key);
    if (!slot) return;
    slots.delete(key);
    lru = lru.filter((k) => k !== key);
    slot.conn.stop();
    slot.untrack();
    slot.term.dispose();
    slot.el.remove();
  }

  function stopAllSockets(): void {
    for (const slot of slots.values()) {
      slot.conn.stop();
      slot.linkState = LINK_IDLE;
    }
    applyBanner(LINK_IDLE);
  }

  function stopOtherSockets(keep: PaneSlot | null): void {
    for (const slot of slots.values()) {
      if (slot === keep) continue;
      slot.conn.stop();
      slot.linkState = LINK_IDLE;
    }
  }

  function aliasOfTab(t: Tab): string | undefined {
    if (isExternalTab(t)) return externalAlias(t);
    return lastViews.find((v) => v.workspace.id === t.wsId)?.workspace.alias;
  }

  function createSlot(t: Tab): PaneSlot {
    const key = tabKey(t);
    const el = h("div", { cls: "term-slot" });
    el.hidden = true;
    screen.append(el);

    const term = new Terminal({
      scrollback: 10000,
      fontFamily: FONT_FAMILY,
      fontSize,
      theme: currentTermTheme(),
      minimumContrastRatio: MIN_CONTRAST,
    });
    const untrack = trackTerm(term);
    const fit = new FitAddon();
    term.loadAddon(fit);

    const ime = createImeEnter(
      () => performance.now(),
      () => void (term.textarea && (term.textarea.value = "")),
    );

    const slot: PaneSlot = {
      key,
      tab: t,
      el,
      term,
      fit,
      conn: null as unknown as AttachSocket,
      untrack,
      ime,
      opened: false,
      lastSize: null,
      termName: "",
      interruptedShown: false,
      linkState: LINK_IDLE,
    };

    const isActive = (): boolean => tab !== null && slot === currentSlot();

    slot.conn = createAttachSocket({
      exit: "stop",
      open: () => {
        if (!slots.has(key) || slot.el.hidden || wrap.hidden) return null;
        const protos = attachProtocols();
        if (protos === null) return null;
        ensureOpen(slot);
        term.reset();
        fit.fit();
        const cols = clampDim(term.cols);
        const rows = clampDim(term.rows);
        slot.lastSize = { cols, rows };
        return new WebSocket(`${attachUrl(slot.tab.wsId, slot.tab.sid)}?cols=${cols}&rows=${rows}`, protos);
      },
      onData: (bytes) => term.write(bytes),
      onGone: () => {
        opts.onGone(slot.tab);
      },
      canRetry: () => tab !== null && slot === currentSlot() && visible() && slots.get(key) === slot,
      retry: () => {
        if (visible() && tab !== null && slot === currentSlot() && slots.get(key) === slot) {
          evaluateSlot(slot);
        }
      },
      onOpen: () => {
        if (isActive()) {
          setMsg("");
          fitAndSend(slot);
        }
      },
      onOpenError: () => {
        if (isActive()) setMsg("Não foi possível abrir o terminal.");
      },
      onLink: (s) => {
        slot.linkState = s;
        if (isActive()) applyBanner(s);
      },
    });

    term.onResize(() => {
      if (isActive()) copyRefresh.resized();
    });
    term.onRender(() => {
      if (isActive() && copyPanel !== null && copyRefresh.rendered()) {
        copyPanel.update(screenRows(slot), term.cols);
      }
    });
    term.onData((d) => {
      const out = ime.data(d);
      if (out !== null) slot.conn.sendText(keybar.typed(out));
    });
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
        focusMenu(layout);
      }
      if (act === "copy") afterKeyCopy(term);
      return false;
    });

    wireTermCopy(term, el);
    wireTermLinks(term);
    wireImagePaste(el, () => imageTargetFor(slot));

    slots.set(key, slot);
    lru = touchKey(lru, key);
    for (const drop of evictKeys(lru, MAX_WARM_TABS, key)) {
      disposeSlot(drop);
    }
    return slot;
  }

  function showOfflineMsg(alias: string, err: string): void {
    const issue = machineIssue(err);
    const action = issue.trust
      ? opts.onTrust
        ? { label: "Confiar…", run: () => opts.onTrust?.(alias) }
        : undefined
      : opts.onReconnect
        ? { label: "Reconectar", run: () => opts.onReconnect?.(alias) }
        : undefined;
    setMsg(offlineText(alias, err), action);
  }

  function evaluateSlot(slot: PaneSlot): void {
    const active = slot === currentSlot();
    if (!active) {
      slot.conn.stop();
      slot.linkState = LINK_IDLE;
      return;
    }
    if (isExternalTab(slot.tab)) {
      const alias = externalAlias(slot.tab);
      const m = lastMachines.find((x) => x.alias === alias);
      if (m?.error) {
        if (slot.conn.hasSocket()) slot.conn.close();
        showOfflineMsg(alias, m.error);
        slot.conn.scheduleRetry();
        return;
      }
      setMsg("");
      if (slot.conn.hasSocket() || slot.conn.retryPending() || !visible() || tab === null) return;
      slot.conn.connect();
      return;
    }

    const view = lastViews.find((v) => v.workspace.id === slot.tab.wsId);
    if (view?.error) {
      if (slot.conn.hasSocket()) slot.conn.close();
      showOfflineMsg(view.workspace.alias, view.error);
      slot.conn.scheduleRetry();
      return;
    }
    const found = findSession(lastViews, slot.tab);
    if (!found) return;
    const s = found.view.sessions[found.index];

    if (s.state === "interrupted") {
      slot.conn.stop();
      setMsg("");
      if (!slot.interruptedShown) {
        slot.interruptedShown = true;
        opts.onInterrupted(found.view, s);
      }
      return;
    }
    slot.interruptedShown = false;
    setMsg("");
    if (slot.conn.hasSocket() || slot.conn.retryPending() || !visible() || tab === null) return;
    slot.conn.connect();
  }

  function switchTo(next: Tab | null): void {
    if (fitTimer !== null) clearTimeout(fitTimer);
    fitTimer = null;
    const prev = currentSlot();
    if (prev) prev.el.hidden = true;
    tab = next;
    keybar.reset();
    setMsg("");
    if (next === null) {
      stopAllSockets();
      wrap.hidden = true;
      layout.keybar.hidden = true;
      return;
    }
    wrap.hidden = false;
    layout.keybar.hidden = false;
    const key = tabKey(next);
    let slot = slots.get(key);
    if (slot) {
      lru = touchKey(lru, key);
    } else {
      slot = createSlot(next);
    }
    slot.el.hidden = false;
    ensureOpen(slot);
    if (slot.term.options.fontSize !== fontSize) {
      slot.term.options.fontSize = fontSize;
    }
    applyBanner(slot.linkState);
    fitAndSend(slot);
    slot.term.focus();
  }

  // Ctrl+= e Ctrl+- mudam a fonte (10 a 24) em todos os slots e não chegam ao terminal nem ao zoom do navegador.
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
    for (const slot of slots.values()) {
      slot.term.options.fontSize = size;
    }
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
      const slot = currentSlot();
      if (!slot || touchY === null || e.touches.length !== 1) return;
      if (!slot.opened || slot.term.modes.mouseTrackingMode === "none") return;
      e.preventDefault();
      const t = e.touches[0];
      touchAcc += t.clientY - touchY;
      touchY = t.clientY;
      const el = slot.term.element;
      if (!el || slot.term.rows <= 0) return;
      const box = el.getBoundingClientRect();
      const cellH = box.height / slot.term.rows;
      const steps = stepsFromDrag(touchAcc, cellH);
      if (steps === 0) return;
      touchAcc -= steps * cellH;
      const { col, row } = cellAt(t.clientX, t.clientY, box, slot.term.cols, slot.term.rows);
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

  // Escondida por 30 s: fecha os sockets de todos os slots. Celular congela timers em segundo plano, então
  // a volta confere o relógio (hiddenAt): >= 30 s fecha e reanexa a ativa; menos, pinga na hora.
  document.addEventListener("visibilitychange", () => {
    if (visible()) {
      if (hiddenTimer !== null) clearTimeout(hiddenTimer);
      hiddenTimer = null;
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      const cur = currentSlot();
      if (away >= HIDDEN_CLOSE_MS) {
        stopAllSockets();
      } else {
        for (const slot of slots.values()) {
          slot.conn.clearRetry();
          if (slot === cur) {
            slot.conn.ping();
          } else {
            slot.conn.stop();
            slot.linkState = LINK_IDLE;
          }
        }
      }
      if (cur) evaluateSlot(cur);
      return;
    }
    hiddenAt = Date.now();
    if (hiddenTimer !== null) clearTimeout(hiddenTimer);
    hiddenTimer = setTimeout(() => {
      hiddenTimer = null;
      if (!visible()) stopAllSockets();
    }, HIDDEN_CLOSE_MS);
  });

  return {
    sync(active, views, machines = [], syncOpts) {
      lastViews = views;
      lastMachines = machines;
      if (!sameTab(active, tab)) switchTo(active);
      const cur = currentSlot();
      if (syncOpts?.singleSocket) stopOtherSockets(cur);
      if (cur) {
        nameTerminal(cur);
        evaluateSlot(cur);
      }
    },
    retain(tabs) {
      const keep = new Set(tabs.map(tabKey));
      for (const key of [...slots.keys()]) {
        if (!keep.has(key)) disposeSlot(key);
      }
      if (tab !== null && !keep.has(tabKey(tab))) {
        tab = null;
        wrap.hidden = true;
        layout.keybar.hidden = true;
        applyBanner(LINK_IDLE);
      }
    },
    refit() {
      scheduleFit();
    },
    send(text) {
      const cur = currentSlot();
      if (!cur || !cur.conn.sendText(text)) return false;
      if (cur.opened) cur.term.focus();
      return true;
    },
    focus() {
      const cur = currentSlot();
      if (cur?.opened) cur.term.focus();
    },
    reloadFont() {
      const next = parseFontSize(readFont(opts.storage));
      if (next === fontSize) return;
      fontSize = next;
      for (const slot of slots.values()) {
        slot.term.options.fontSize = next;
      }
      fitAndSend();
    },
    reconnectAlias(alias) {
      const cur = currentSlot();
      for (const slot of slots.values()) {
        if (aliasOfTab(slot.tab) !== alias) continue;
        slot.conn.stop();
        slot.conn.setAttempt(0);
        slot.linkState = LINK_IDLE;
        if (slot === cur && visible()) evaluateSlot(slot);
      }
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
