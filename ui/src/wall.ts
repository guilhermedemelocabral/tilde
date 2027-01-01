// Mural: barra de layouts, grade de quadros ao vivo e gravação da disposição no motor.
// Regras de tela ficam aqui; o modelo do layout está em wall-model, a disposição em wall-slots, as mudanças
// e a gravação que relê o mural antes do PUT em wall-intent e wall-sync, e o terminal de cada quadro em wall-tile.
import { ApiError, deleteWallLayout, getWall, putWall, type Session, type WallDoc, type WallLayout, type WallRect, type WorkspaceView } from "./api";
import { errorText, h, replaceAround } from "./dom";
import { ICON_CLOSE, ICON_EXPAND, ICON_GRIP, ICON_MORE, ICON_PLUS, glyph, stateIcon, type SessionState } from "./icons";
import { HIDDEN_CLOSE_MS } from "./reconnect";
import type { Tab } from "./state";
import { autoBar, autoLayout, densityText, EMPTY_TILE_MSG, FALLBACK_LAYOUT, featureOffReason, FIT_FEATURE_ID, FIT_ID, fitButtonText, fitByDefault, GONE_TILE_MSG, gridArea, isFitId, resolveLayout, tileCount, tilesOf, type DensityItem } from "./wall-model";
import { clampKanbanTarget, kanbanReorderIndices, liveMask, nextTile, onWallKeys as keysOnWall, slotKey, WALL_LIVE_MAX, type Slot } from "./wall-slots";
import { applyIntents, endedKeys, pruneReady, sameWall, type IntentCtx, type WallIntent } from "./wall-intent";
import { createWallSync } from "./wall-sync";
import { CELL_RATIO_MIN, ConnectQueue, FIT_MAX_ROWS, FIT_RATIO_MIN, WALL_CONNECT_LIMIT, WALL_GRID_GAP, autoCols, barHeightGuess, fitDims, gridBox, tileMinBox } from "./wall-fit";
import { FONT_FAMILY } from "./terminal";
import { createTileTerm, type TileTerm } from "./wall-tile";
import { structureKey, termKeysWanted } from "./wall-rebuild";
import { applySplitterDelta, boundarySegments, defaultWeights, loadRatios, normalizeWeights, ratioKey, saveRatios, SPLIT_STEP_FRAC, weightsCss, type RatioMap } from "./wall-split";
import { ZOOM_HINT, type AppShortcut } from "./term-keys";
import { blockUntil, blocksPointer, escLeavesZoom } from "./wall-input";
import { onDemand } from "./lazy";
import { confirmDialog } from "./choices";
import { showToast } from "./toast";
import { findSession, tabInfo, withMachine } from "./view";

export interface WallOpts {
  main: HTMLElement; // layout.main
  storage: Storage; // a mesma do terminal principal: a letra base dos quadros sai dela
  sidebar: HTMLElement; // menu lateral: a grade automática conta como se ele estivesse aberto
  onChange(): void; // ampliou, voltou ou mudou quem está no mural: main.ts repinta
  onInterrupted(v: WorkspaceView, s: Session): void; // "Reabrir…" num quadro interrompido
  onMenu(v: WorkspaceView, s: Session): void; // ⋯ do quadro: o mesmo menu da tarefa (encerrar, arquivar…)
  onPickEmpty?(tile: number): void; // clique ou Enter num quadro vazio: escolher ou criar tarefa nele
  onReconnect?(alias: string): void; // "Reconectar" num quadro cuja máquina está sem conexão
  onShortcut?(sc: AppShortcut): void; // atalho global pressionado com foco dentro de um quadro
  refresh(): void; // sessão acabou num quadro
}

// O que a lista de "Pôr no Mural…" precisa saber de cada quadro desta tela.
export interface WallFrames {
  count: number; // quadros desta tela
  fit: boolean; // Ajustar (af ou bf): as tarefas ficam em sequência e a grade cresce
  free: number; // próximo quadro livre (wall-slots.nextTile); -1 sem vaga
  tiles: ({ title: string; machine: string } | null)[]; // quem ocupa cada quadro; null: vazio
}

export interface WallCtl {
  gridEl: HTMLElement; // .wall-grid, fonte de arrasto entre quadros pelo cabeçalho
  load(): Promise<void>; // GET /api/wall; erro fica na barra do mural. Depois relê ao voltar à página
  setActive(on: boolean): void; // false: esconde, sai do ampliado/editor e agenda liberação após grace period
  sync(views: WorkspaceView[], listedAt: number): void; // a cada pintura; listedAt: quando a listagem foi pedida
  drop(t: Tab, tile: number): void; // arrastar uma sessão para um quadro (wall-input)
  openSplit(left: Tab, right: Tab): void; // abrir duas tarefas lado a lado (2×1) no Mural
  kanbanBegin(t: Tab, x: number, y: number): boolean; // arrasto fluido estilo Kanban (FLIP ao vivo)
  kanbanMove(x: number, y: number): void;
  kanbanCommit(): void;
  kanbanCancel(): void;
  zoomed(): Tab | null; // a sessão ampliada, ou null
  editing(): boolean; // true com o editor do Personalizado aberto
  onWallKeys(): Set<string>;
  ready(): boolean; // o motor respondeu GET /api/wall: o Mural pode receber tarefas
  hasSlots(): boolean; // há pelo menos 1 tarefa ocupando algum quadro salvo
  has(t: Tab): boolean; // a tarefa está em algum quadro (mesmo um fora desta tela)
  frames(): WallFrames;
  put(t: Tab, tile: number): void; // "Pôr no Mural…": a tarefa no quadro escolhido
  take(t: Tab): void; // "Tirar do Mural"
  placeNew(t: Tab, tile?: number): void; // tarefa recém-criada: ocupa o quadro pedido (ou o primeiro livre) assim que a lista a trouxer
  reconnectAlias(alias: string): void; // refaz os sockets dos quadros ao vivo pertencentes à máquina
}

// O que as janelas de ações usam do Mural.
export type WallPort = Pick<WallCtl, "has" | "frames" | "put" | "take" | "placeNew">;

const PAUSED_MSG = `Pausado: o mural mostra até ${WALL_LIVE_MAX} quadros ao vivo. Duplo clique amplia.`;
const SAVE_DELAY_MS = 300;
// Mantém xterms/sockets do Mural vivos por 25 s ao consultar outra aba, evitando "Conectando…" na volta.
const WALL_IDLE_RELEASE_MS = 25_000;
// Tarefa recém-criada que a lista do motor ainda não trouxe: o Mural espera até aqui, depois desiste.
const NEW_TASK_WAIT_MS = 20_000;
// Redimensionar: a grade se ajusta na hora; trocar colunas espera a área parar de mudar, para não
// derrubar e refazer a conexão dos quadros a cada passo do arrasto da janela.
const RESIZE_SETTLE_MS = 200;
// Este aparelho já viu uma escolha de layout do Mural (wall-model.fitByDefault).
const CHOSEN_KEY = "tilde.wallChosen";

// Largura do caractere por 1 px de letra na fonte do terminal, medida uma vez (a mesma sonda de
// wall-tile). 0 enquanto não mediu.
let charWPerPx = 0;
function measureCharW(): number {
  if (charWPerPx > 0) return charWPerPx;
  const probe = h("span", { text: "MMMMMMMMMM" });
  probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:100px ${FONT_FAMILY}`;
  document.body.append(probe);
  const w = probe.getBoundingClientRect().width;
  probe.remove();
  if (w > 0) charWPerPx = w / 1000;
  return charWPerPx;
}

// Aparelho de toque: o cabeçalho do quadro tem botões de 44 px (styles.css) e a conta do quadro mínimo sabe disso.
function isCoarse(): boolean {
  return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}

type Kind = "empty" | "paused" | "offline" | "interrupted" | "live";

// Como um quadro se mostra. tab/view/session são null quando não se aplicam.
interface Desc {
  kind: Kind;
  title: string;
  machine: string; // alias da máquina da tarefa; "" no quadro vazio
  state: SessionState;
  msg: string;
  tab: Tab | null;
  view: WorkspaceView | null;
  session: Session | null;
}

// "título · máquina" do cabeçalho do quadro e da barra do ampliado: o título encolhe com reticências e a
// máquina fica sempre à vista. cls é a classe do conjunto (.tile-title, .wall-zoom-title).
function whereEl(cls: string, title: string, machine: string): HTMLElement {
  const el = h("span", { cls: `${cls} where` }, h("span", { cls: "where-name" }), h("span", { cls: "where-machine" }));
  setWhere(el, title, machine);
  return el;
}

function setWhere(el: HTMLElement, title: string, machine: string): void {
  const name = el.querySelector<HTMLElement>(".where-name");
  const mach = el.querySelector<HTMLElement>(".where-machine");
  if (name) name.textContent = title;
  if (mach) mach.textContent = machine === "" ? "" : `· ${machine}`;
  // O título corta com reticências: o nome inteiro fica à mão no ponteiro.
  el.title = withMachine(title, machine);
}

/** Miniatura do layout: a grade com um quadradinho por quadro. Barra de layouts e aba Mural.
 * widthPx: largura da miniatura (a dos automáticos segue o formato da tela); sem ela, a do CSS. */
export function miniIcon(l: WallLayout, widthPx?: number): HTMLSpanElement {
  const ic = h("span", { cls: "wall-ic" });
  ic.style.gridTemplate = `repeat(${l.rows}, 1fr) / repeat(${l.cols}, 1fr)`;
  if (widthPx !== undefined) ic.style.width = `${widthPx}px`;
  for (const t of tilesOf(l)) {
    const cell = h("i");
    cell.style.gridArea = gridArea(t);
    ic.append(cell);
  }
  return ic;
}

// Estado de um quadro, a partir da disposição e da lista de sessões. paused: fora dos 16 ao vivo.
function describe(slot: Slot, paused: boolean, views: WorkspaceView[]): Desc {
  if (slot === null) {
    return { kind: "empty", title: "", machine: "", state: "offline", msg: EMPTY_TILE_MSG, tab: null, view: null, session: null };
  }
  const info = tabInfo(views, slot);
  const found = findSession(views, slot);
  const view = found?.view ?? views.find((v) => v.workspace.id === slot.wsId) ?? null;
  const base = { title: info.title, machine: info.machine, state: info.state, tab: slot, view };
  if (paused) return { ...base, kind: "paused", msg: PAUSED_MSG, session: null };
  if (view?.error) return { ...base, kind: "offline", msg: `Sem conexão com ${view.workspace.alias}.`, session: null };
  if (!found) return { ...base, kind: "offline", msg: GONE_TILE_MSG, session: null };
  const session = found.view.sessions[found.index];
  if (session.state === "interrupted") {
    const what = session.cmd.trim() !== "" ? session.cmd.trim() : "";
    const msg = what !== "" ? `${what} · interrompida.` : "Sessão interrompida.";
    return { ...base, kind: "interrupted", msg, session };
  }
  return { ...base, kind: "live", msg: "", session };
}

export function createWall(opts: WallOpts): WallCtl {
  let doc: WallDoc | null = null;
  let loadErr = "";
  let noteErr = ""; // erro de gravar ou de apagar layout (a nota da barra)
  let layoutId = "a2";
  let slots: Slot[] = [];
  let active = false;
  let hiddenLong = false; // página escondida por HIDDEN_CLOSE_MS: quadros desconectados
  let lastViews: WorkspaceView[] = [];
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;
  let ratios: RatioMap = loadRatios(opts.storage);
  let colWeights: number[] = [1];
  let rowWeights: number[] = [1];
  let curRatioKey = "";
  let curTiles: WallRect[] = [];

  interface KanbanSession {
    tab: Tab;
    fromIdx: number;
    curTarget: number;
    origNodes: HTMLElement[];
    origRects: DOMRect[];
    origAreas: string[];
    occupied: boolean[];
    fitMode: boolean;
    card: HTMLDivElement;
    grabX: number;
    grabY: number;
    cardW: number;
    cardH: number;
    flipTimers: ReturnType<typeof setTimeout>[];
  }
  let kanban: KanbanSession | null = null;
  let kanbanPendingApply = false;
  const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let structKey = ""; // estrutura da grade: quando muda, a grade é refeita
  let contentKey = ""; // título, estado e mensagens da última pintura
  let lastDescs: Desc[] = []; // o que cada quadro mostra agora (lido pelos cliques)
  let barKey = "";
  let zoom: Tab | null = null; // sessão ampliada: o terminal normal mostra esta; o mural fica escondido
  let editor: { close(): void } | null = null; // editor do Personalizado: esconde barra e grade enquanto aberto
  let blockedUntil = 0; // até aqui, cliques e duplos cliques na página são ignorados (wall-input.blockUntil)
  // Um TileTerm por sessão ao vivo, chave slotKey. Some quando a sessão sai do mural ou para de estar ao vivo.
  const terms = new Map<string, TileTerm>();
  // Uma fila para o mural inteiro: no máximo WALL_CONNECT_LIMIT anexos em andamento.
  const queue = new ConnectQueue(WALL_CONNECT_LIMIT);
  // Tarefas recém-criadas à espera da lista do motor (placeNew). Uma tarefa que a lista ainda não traz
  // seria podada da disposição (pruneSlots) na próxima pintura, então ela só entra quando aparece.
  let waiting: { tab: Tab; at: number; tile?: number }[] = [];

  const bar = h("div", { cls: "wall-bar", attrs: { role: "toolbar", "aria-label": "Layouts do mural" } });
  const barBtns = (): HTMLButtonElement[] => [...bar.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const syncBarStop = (pick?: HTMLButtonElement): void => {
    const list = barBtns();
    if (list.length === 0) return;
    const activeEl = document.activeElement;
    const stop =
      pick ??
      (activeEl instanceof HTMLButtonElement && list.includes(activeEl) ? activeEl : null) ??
      list.find((b) => b.getAttribute("aria-pressed") === "true") ??
      list[0];
    for (const b of list) {
      const want = b === stop ? 0 : -1;
      if (b.tabIndex !== want) b.tabIndex = want;
    }
  };
  bar.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLButtonElement) syncBarStop(e.target);
  });
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const list = barBtns();
    if (list.length === 0) return;
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (e.key === "ArrowRight") next = i < 0 ? 0 : (i + 1) % list.length;
    else if (e.key === "ArrowLeft") next = i <= 0 ? list.length - 1 : i - 1;
    else if (e.key === "Home") next = 0;
    else next = list.length - 1;
    e.preventDefault();
    syncBarStop(list[next]);
    list[next]?.focus();
  });
  const grid = h("div", { cls: "wall-grid" });
  const sashLayer = h("div", { cls: "wall-sashes" });
  const gridWrap = h("div", { cls: "wall-grid-wrap" }, grid, sashLayer);
  // Nota da barra (contagem ou erro): região viva que existe desde o começo e nunca sai da barra; só o texto muda.
  const noteEl = h("span", { cls: "wall-note", attrs: { role: "status" } });
  // Área do mural: ocupa o espaço; a grade fica centralizada nela no tamanho que gridBox calcula.
  const fit = h("div", { cls: "wall-fit" }, gridWrap);
  const section = h("section", { cls: "wall" }, bar, fit);
  section.hidden = true;
  opts.main.append(section);
  // Colunas e linhas do layout atual (renderGrid as grava; fitGrid as usa).
  let gridCols = 1;
  let gridRows = 1;
  // Piso da proporção da célula: 4:3 nas grades de linhas; 1:1 no "Ajustar" (célula quadrada enche
  // a tela em vez de deixar faixa vazia). gridBox usa isto; renderGrid grava.
  let gridRatioMin = CELL_RATIO_MIN;

  // Põe a grade no tamanho de gridBox dentro da área medida (a área menos o padding da grade).
  // Área zerada (mural escondido): mantém o tamanho anterior até a área voltar a ter medida.
  function fitGrid(): void {
    const cs = getComputedStyle(grid);
    const padW = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padH = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const box = gridBox(fit.clientWidth - padW, fit.clientHeight - padH, gridCols, gridRows, WALL_GRID_GAP, gridRatioMin);
    if (box.w <= 0 || box.h <= 0) return;
    // box-sizing é border-box (styles.css): o padding entra no tamanho declarado.
    grid.style.width = `${box.w + padW}px`;
    grid.style.height = `${box.h + padH}px`;
    gridWrap.style.width = `${box.w + padW}px`;
    gridWrap.style.height = `${box.h + padH}px`;
    positionSashes();
  }

  function applyWeightsToGrid(): void {
    grid.style.gridTemplateColumns = weightsCss(colWeights);
    grid.style.gridTemplateRows = weightsCss(rowWeights);
    positionSashes();
  }

  function saveCurrentRatios(): void {
    if (!curRatioKey) return;
    ratios = { ...ratios, [curRatioKey]: { cols: colWeights, rows: rowWeights } };
    saveRatios(opts.storage, ratios);
  }

  function resetCurrentRatios(): void {
    colWeights = defaultWeights(gridCols);
    rowWeights = defaultWeights(gridRows);
    if (curRatioKey) {
      const next = { ...ratios };
      delete next[curRatioKey];
      ratios = next;
      saveRatios(opts.storage, ratios);
    }
    applyWeightsToGrid();
  }

  function loadWeightsFor(lay: WallLayout): void {
    curRatioKey = ratioKey(lay.id, lay.cols, lay.rows);
    const saved = ratios[curRatioKey];
    colWeights = saved ? normalizeWeights(saved.cols, lay.cols) : defaultWeights(lay.cols);
    rowWeights = saved ? normalizeWeights(saved.rows, lay.rows) : defaultWeights(lay.rows);
  }

  function trackStarts(weights: readonly number[], innerPx: number, count: number): { sizes: number[]; starts: number[] } {
    const gapTotal = Math.max(0, count - 1) * WALL_GRID_GAP;
    const avail = Math.max(0, innerPx - gapTotal);
    const sum = weights.reduce((a, b) => a + b, 0) || count;
    const sizes = weights.map((w) => (avail * w) / sum);
    const starts: number[] = [];
    let acc = 0;
    for (let i = 0; i < sizes.length; i++) {
      starts.push(acc);
      acc += sizes[i] + WALL_GRID_GAP;
    }
    return { sizes, starts };
  }

  function renderSashes(): void {
    const segs = boundarySegments(gridCols, gridRows, curTiles);
    sashLayer.replaceChildren(
      ...segs.map((seg) => {
        const el = h("div", {
          cls: `wall-sash ${seg.axis}`,
          attrs: {
            role: "separator",
            "aria-orientation": seg.axis === "col" ? "vertical" : "horizontal",
            "aria-label": seg.axis === "col" ? "Redimensionar colunas" : "Redimensionar linhas",
            title: "Arrastar para redimensionar (duplo clique iguala)",
            tabindex: "0",
            "data-axis": seg.axis,
            "data-index": String(seg.index),
            "data-start": String(seg.start),
            "data-end": String(seg.end),
          },
        });
        el.addEventListener("dblclick", (e) => {
          e.preventDefault();
          e.stopPropagation();
          resetCurrentRatios();
        });
        el.addEventListener("keydown", (e) => {
          const isCol = seg.axis === "col";
          if (e.key === "Home") {
            e.preventDefault();
            resetCurrentRatios();
            return;
          }
          const delta =
            isCol && e.key === "ArrowLeft" ? -SPLIT_STEP_FRAC
            : isCol && e.key === "ArrowRight" ? SPLIT_STEP_FRAC
            : !isCol && e.key === "ArrowUp" ? -SPLIT_STEP_FRAC
            : !isCol && e.key === "ArrowDown" ? SPLIT_STEP_FRAC
            : 0;
          if (delta === 0) return;
          e.preventDefault();
          if (isCol) colWeights = applySplitterDelta(colWeights, seg.index, delta, 1);
          else rowWeights = applySplitterDelta(rowWeights, seg.index, delta, 1);
          applyWeightsToGrid();
          saveCurrentRatios();
        });
        el.addEventListener("pointerdown", (e) => {
          if (e.pointerType !== "touch" && e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          const isCol = seg.axis === "col";
          const startPos = isCol ? e.clientX : e.clientY;
          const startWeights = isCol ? [...colWeights] : [...rowWeights];
          const cs = getComputedStyle(grid);
          const totalPx = isCol
            ? Math.max(1, grid.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))
            : Math.max(1, grid.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            // segue sem captura
          }
          el.classList.add("is-dragging");
          document.body.classList.add(isCol ? "wall-resizing-col" : "wall-resizing-row");
          const onMove = (ev: PointerEvent): void => {
            if (ev.pointerId !== e.pointerId) return;
            const d = (isCol ? ev.clientX : ev.clientY) - startPos;
            const next = applySplitterDelta(startWeights, seg.index, d, totalPx);
            if (isCol) colWeights = next;
            else rowWeights = next;
            applyWeightsToGrid();
          };
          const onEnd = (ev: PointerEvent): void => {
            if (ev.pointerId !== e.pointerId) return;
            el.removeEventListener("pointermove", onMove);
            el.removeEventListener("pointerup", onEnd);
            el.removeEventListener("pointercancel", onEnd);
            el.classList.remove("is-dragging");
            document.body.classList.remove("wall-resizing-col", "wall-resizing-row");
            saveCurrentRatios();
          };
          el.addEventListener("pointermove", onMove);
          el.addEventListener("pointerup", onEnd);
          el.addEventListener("pointercancel", onEnd);
        });
        return el;
      }),
    );
    positionSashes();
  }

  function positionSashes(): void {
    const sashes = sashLayer.children;
    if (sashes.length === 0) return;
    const cs = getComputedStyle(grid);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const padT = parseFloat(cs.paddingTop) || 0;
    const padB = parseFloat(cs.paddingBottom) || 0;
    const innerW = Math.max(0, grid.clientWidth - padL - padR);
    const innerH = Math.max(0, grid.clientHeight - padT - padB);
    const cols = trackStarts(colWeights, innerW, gridCols);
    const rows = trackStarts(rowWeights, innerH, gridRows);
    for (const node of Array.from(sashes) as HTMLElement[]) {
      const axis = node.dataset.axis;
      const idx = Number(node.dataset.index);
      const start = Number(node.dataset.start);
      const end = Number(node.dataset.end);
      if (axis === "col") {
        const x = padL + cols.starts[idx] - WALL_GRID_GAP / 2;
        const y0 = padT + rows.starts[start];
        const y1 = padT + rows.starts[end - 1] + rows.sizes[end - 1];
        node.style.left = `${x - 4}px`;
        node.style.top = `${y0}px`;
        node.style.width = "8px";
        node.style.height = `${Math.max(0, y1 - y0)}px`;
      } else {
        const y = padT + rows.starts[idx] - WALL_GRID_GAP / 2;
        const x0 = padL + cols.starts[start];
        const x1 = padL + cols.starts[end - 1] + cols.sizes[end - 1];
        node.style.left = `${x0}px`;
        node.style.top = `${y - 4}px`;
        node.style.width = `${Math.max(0, x1 - x0)}px`;
        node.style.height = "8px";
      }
      const weights = axis === "col" ? colWeights : rowWeights;
      const sum = weights.reduce((a, b) => a + b, 0) || weights.length;
      const pct = Math.round(((weights[idx - 1] ?? 1) / sum) * 100);
      node.setAttribute("aria-valuemin", "15");
      node.setAttribute("aria-valuemax", "85");
      node.setAttribute("aria-valuenow", String(pct));
    }
  }
  // Mudou a área: a grade se ajusta na hora; a grade automática pode ganhar ou perder colunas, então
  // depois de RESIZE_SETTLE_MS repinta tudo (apply só refaz a grade quando a estrutura muda).
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  function onResize(): void {
    fitGrid();
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      apply(lastViews);
    }, RESIZE_SETTLE_MS);
  }
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => onResize()).observe(fit);

  // Ampliado: a sessão aparece no terminal normal (term-wrap), com esta barra em cima dele.
  const back = h("button", {
    cls: "btn",
    text: "← Mural",
    attrs: { type: "button", "aria-label": "Voltar ao mural (Esc)", title: "Voltar ao mural (Esc)" },
    on: { click: () => unzoom() },
  });
  const zoomTitle = whereEl("wall-zoom-title", "", "");
  const zoomBar = h(
    "div",
    { cls: "wall-zoom", on: { dblclick: () => unzoom() } },
    back,
    zoomTitle,
    h("span", { cls: "wall-zoom-hint", text: ZOOM_HINT }),
  );
  zoomBar.hidden = true;
  opts.main.insertBefore(zoomBar, opts.main.querySelector(".term-wrap"));

  // Área (px) da conta das colunas automáticas: a do Mural como se o menu estivesse aberto, para
  // abrir e fechar o menu não mudar quantos quadros cabem.
  // Mural escondido: estima pela área principal menos a barra do Mural (o menu mostra apagadas as
  // sessões que estão nos quadros, então a conta vale antes de o Mural abrir). null: sem medida.
  let lastArea: { w: number; h: number } | null = null;
  // Altura da barra medida quando o Mural está na tela. barHeightGuess é só o chute da primeira vez (mais alto
  // no toque, onde os botões têm 44 px): em tela estreita a barra quebra linha, e o chute fixo daria grade maior
  // ou menor que o espaço.
  let barH = barHeightGuess(isCoarse());
  function autoArea(): { w: number; h: number } | null {
    const cs = getComputedStyle(grid);
    const padW = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padH = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const side = getComputedStyle(opts.sidebar);
    // Fechado em tela larga: devolve a largura salva (--menu-w), pois width computado é 0 durante o colapso.
    const closed = opts.sidebar.classList.contains("closed") && side.position !== "absolute";
    const reserve = closed ? parseFloat(side.getPropertyValue("--menu-w")) || 240 : 0;
    let w = fit.clientWidth - padW;
    let hh = fit.clientHeight - padH;
    const shown = w > 0 && hh > 0;
    if (shown) barH = bar.offsetHeight || barH;
    if (!shown) {
      w = opts.main.clientWidth - padW;
      hh = opts.main.clientHeight - barH - padH;
    }
    if (!(w - reserve > 0 && hh > 0)) return lastArea;
    const area = { w: w - reserve, h: hh };
    if (shown) lastArea = area;
    return area;
  }

  // Quantos quadros têm sessão (o "Ajustar" dimensiona a grade por este número).
  function usedSlots(): number {
    return slots.reduce((n, s) => (s === null ? n : n + 1), 0);
  }

  // Grade que a tela mostra: o automático com as colunas que cabem aqui (sem caber as linhas
  // pedidas, uma a menos de cada vez); o Ajustar resolve linhas e colunas pelas sessões; layout
  // salvo, como veio.
  function concrete(l: WallLayout): WallLayout {
    if (!l.auto) return l;
    const area = autoArea();
    if (!area) return l; // sem medida ainda: o desenho padrão do preset
    const min = tileMinBox(measureCharW(), isCoarse());
    if (isFitId(l.id)) {
      // Com destaque o 1º quadro come 4 células por um só quadro: três a mais na conta da grade.
      const fit = fitDims(area.w, area.h, Math.max(1, usedSlots() + (l.merges.length > 0 ? 3 : 0)), WALL_GRID_GAP, min);
      if (fit.cols > 0) return autoLayout(l, fit.cols, fit.rows);
      // Sessões demais para a letra mínima: cai no maior número de linhas que a tela aguenta.
    }
    let rows = isFitId(l.id) ? FIT_MAX_ROWS : l.rows;
    let cols = autoCols(area.w, area.h, rows, WALL_GRID_GAP, min);
    while (cols === 0 && rows > 1) {
      rows -= 1;
      cols = autoCols(area.w, area.h, rows, WALL_GRID_GAP, min);
    }
    return autoLayout(l, Math.max(1, cols), rows);
  }

  // Layout escolhido (o salvo, ou o a2 quando o salvo sumiu ou é inválido) e a grade dele nesta tela.
  function chosen(): WallLayout | null {
    return doc ? resolveLayout(doc.presets, doc.layouts, layoutId) : null;
  }
  function current(): WallLayout | null {
    const l = chosen();
    return l ? concrete(l) : null;
  }

  // Miniatura dos automáticos: 14 px de altura e a largura no formato da área (de 18 a 44 px).
  function autoIconWidth(): number {
    const a = lastArea;
    return a ? Math.round(Math.min(44, Math.max(18, (14 * a.w) / a.h))) : 22;
  }

  // Já houve escolha de layout vista neste aparelho? Sem armazenamento, vale só nesta página. O marcador é lido
  // de novo a cada load(): outra aba deste aparelho pode ter escolhido depois que esta abriu, e o Ajustar
  // automático não pode passar por cima da escolha dela.
  let chosenHere = false;
  function readChosen(): void {
    try {
      if (opts.storage.getItem(CHOSEN_KEY) === "1") chosenHere = true;
    } catch {
      // armazenamento bloqueado
    }
  }
  readChosen();
  function markChosen(): void {
    if (chosenHere) return;
    chosenHere = true;
    try {
      opts.storage.setItem(CHOSEN_KEY, "1");
    } catch {
      // armazenamento bloqueado
    }
  }

  // O Mural é um só para todos os aparelhos do motor, e PUT /api/wall grava a lista inteira. Cada mudança desta
  // tela é uma intenção (wall-intent); gravar relê o mural e reaplica as intenções antes do PUT, uma gravação
  // por vez (wall-sync). doc, layoutId e slots são o espelho do que o sync mostra (mirror).
  const sync = createWallSync(
    { get: getWall, put: putWall, now: () => performance.now(), status: (e) => (e instanceof ApiError ? e.status : 0) },
    ctxOf,
  );
  let started = false; // load() já foi pedido: há Mural para reler
  let reloading = false;

  // A regra das intenções com os layouts de um documento do motor e as medidas desta tela.
  function ctxOf(d: WallDoc): IntentCtx {
    return {
      tiles: (id) => tilesOf(concrete(resolveLayout(d.presets, d.layouts, id))).length,
      known: (id) => d.presets.some((p) => p.id === id) || d.layouts.some((l) => l.id === id),
    };
  }

  function mirror(): void {
    doc = sync.doc();
    ({ layoutId, slots } = sync.wall());
  }

  // Mudança desta tela: vale na tela na hora e grava em seguida. true: mudou (a que não muda nada não grava).
  function change(it: WallIntent): boolean {
    if (!sync.change(it)) return false;
    mirror();
    scheduleSave();
    return true;
  }

  function scheduleSave(): void {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void save();
    }, SAVE_DELAY_MS);
  }

  // apply só refaz o que mudou (structKey, contentKey, barKey); o menu repinta só se a disposição mudou.
  function repaint(moved: boolean): void {
    apply(lastViews);
    if (moved) opts.onChange();
  }

  // Sem a leitura de antes de gravar nada é gravado (a lista desta tela pode estar velha): a nota diz que não
  // salvou, e a mudança espera a próxima gravação ou a volta à página.
  async function save(): Promise<void> {
    const r = await sync.write();
    if (r.kind === "idle") return;
    noteErr = r.kind === "failed" ? `Não salvei o mural: ${errorText(r.error)}` : "";
    mirror();
    repaint(r.moved);
  }

  // O × do quadro: a tarefa que está nele sai do Mural (de onde estiver no motor), com Desfazer por 5 s.
  function clearAt(i: number): void {
    const t = i < slots.length ? slots[i] : null;
    if (t === null || !change({ kind: "take", tab: t })) return;
    opts.onChange();
    const info = tabInfo(lastViews, t);
    showToast(`Removida do Mural: ${info.title}`, {
      ms: 5000,
      action: {
        label: "Desfazer",
        run: () => {
          if (change({ kind: "put", tab: t, tile: i, over: null })) opts.onChange();
        },
      },
    });
  }

  function choose(id: string): void {
    if (!doc) return;
    // Tocar no layout que já está em uso também é uma escolha ("2 linhas" no a2 de fábrica): sem marcar, o
    // Ajustar automático passaria por cima dele na próxima carga.
    markChosen();
    if (id === layoutId) return;
    if (change({ kind: "layout", id })) opts.onChange();
  }

  // Só quadro ocupado com terminal ou pausado amplia (o interrompido e o sem conexão não).
  function zoomable(d: Desc): boolean {
    return d.tab !== null && (d.kind === "live" || d.kind === "paused");
  }

  // Amplia o quadro i: o terminal normal mostra a sessão; o foco vai para "← Mural".
  function zoomTile(i: number): void {
    const d = lastDescs[i];
    if (!d || !zoomable(d) || !d.tab) return;
    zoom = d.tab;
    blockedUntil = blockUntil(Date.now());
    opts.onChange();
    back.focus();
  }

  // Volta ao mural (idempotente) e põe o foco no quadro da sessão.
  function unzoom(): void {
    if (zoom === null) return;
    const was = zoom;
    zoom = null;
    blockedUntil = blockUntil(Date.now());
    opts.onChange();
    const i = slots.findIndex((s) => s !== null && slotKey(s) === slotKey(was));
    grid.querySelector<HTMLElement>(`[data-tile="${i}"]`)?.focus();
  }

  // Barra do ampliado: visível só com zoom; "título · máquina" da lista atual.
  function renderZoom(): void {
    // Só escreve o que mudou: atribuir o mesmo valor ainda conta como mutação, e isto roda a cada poll.
    if (zoomBar.hidden !== (zoom === null)) zoomBar.hidden = zoom === null;
    if (zoom === null) return;
    const info = tabInfo(lastViews, zoom);
    setWhere(zoomTitle, info.title, info.machine);
  }

  // Abre o editor no lugar da barra e da grade. Os quadros seguem conectados, escondidos. O editor vem por
  // import() (lazy.ts): só quem clica em "＋ Personalizado" o carrega.
  let editorLoading = false;
  async function startEdit(): Promise<void> {
    if (editor !== null || editorLoading) return;
    editorLoading = true;
    const m = await onDemand(() => import("./wall-editor"), "o editor de layouts", (msg) => void showToast(msg, { alert: true, ms: 8000 }));
    editorLoading = false;
    // Saiu do Mural (ou abriu o editor por outro caminho) enquanto o módulo chegava: nada a abrir.
    if (m === null || editor !== null || !active) return;
    bar.hidden = true;
    fit.hidden = true;
    editor = m.openWallEditor({
      host: section,
      onSaved(l) {
        doc?.layouts.push(l);
        markChosen();
        change({ kind: "layout", id: l.id });
        stopEdit();
      },
      onClose: () => stopEdit(),
    });
  }

  // Fecha o editor e volta a barra e a grade (idempotente).
  function stopEdit(): void {
    if (editor === null) return;
    editor.close();
    editor = null;
    bar.hidden = false;
    fit.hidden = false;
    apply(lastViews);
    opts.onChange();
  }

  async function removeLayout(l: WallLayout): Promise<void> {
    if (!(await confirmDialog(`Apagar o layout ${l.name}?`, "O layout some em todos os aparelhos que usam este motor. As tarefas nos quadros continuam onde estão.", { danger: true, ok: "Apagar layout" }))) return;
    try {
      await deleteWallLayout(l.id);
    } catch (e) {
      noteErr = `Não apaguei o layout: ${errorText(e)}`;
      apply(lastViews);
      return;
    }
    // Apagar o layout em uso devolve o Mural ao a2 do motor. Este aparelho já viu esse layout em uso
    // (markChosen ao carregar ou ao escolher), então load() não troca para o Ajustar: fica "2 linhas".
    await load();
  }

  function presetButton(p: WallLayout, mine: boolean, cur: WallLayout | null): HTMLElement {
    return h(
      "button",
      {
        cls: mine ? "wall-preset mine" : "wall-preset",
        attrs: {
          type: "button",
          "aria-label": mine ? `Layout ${p.name} (seu)` : `Layout ${p.name}`,
          title: p.name,
          "aria-pressed": String(cur?.id === p.id),
        },
        on: { click: () => choose(p.id) },
      },
      miniIcon(p),
    );
  }

  // Ajustar às tarefas (preset af): a grade sai de quantas tarefas estão nos quadros. Ícone e número são a
  // grade desta tela para essa conta, para o botão mostrar o que o clique faz. Pressionado nos
  // dois ajustes (com ou sem destaque): o que liga o destaque é o botão Destaque.
  function fitButton(cur: WallLayout | null): HTMLElement | null {
    const p = doc?.presets.find((x) => x.id === FIT_ID);
    if (!p) return null; // motor sem o preset: sem botão
    const featureOn = cur?.id === FIT_FEATURE_ID;
    const layout = featureOn ? doc?.presets.find((x) => x.id === FIT_FEATURE_ID) ?? p : p;
    const shown = concrete(layout);
    const text = fitButtonText(featureOn, tileCount(shown), usedSlots());
    return h(
      "button",
      {
        cls: "wall-preset wall-fit-chip",
        attrs: { type: "button", "aria-label": text, title: text, "aria-pressed": String(cur !== null && isFitId(cur.id)) },
        on: { click: () => choose(featureOn ? FIT_FEATURE_ID : FIT_ID) },
      },
      miniIcon(shown, autoIconWidth()),
      // A palavra, não a contagem de quadros: a contagem muda com o aparelho e com o Destaque e mora na nota.
      h("span", { cls: "wall-count", text: "Ajustar", attrs: { "aria-hidden": "true" } }),
    );
  }

  // Botão de densidade (1 a 4 linhas): a grade desta tela para o que o clique grava (wall-model.autoBar) e o
  // número de linhas ("1" a "4", sob o rótulo "linhas"). Quantos quadros isso dá fica no nome e no title, e na
  // nota da barra. Clicar no que já está salvo não grava nada (choose).
  function densityButton(d: DensityItem): HTMLElement {
    const text = densityText(d.rows, tileCount(d.shown));
    return h(
      "button",
      {
        cls: "wall-preset",
        attrs: { type: "button", "aria-label": text, title: text, "aria-pressed": String(d.pressed) },
        on: { click: () => choose(d.target) },
      },
      miniIcon(d.shown, autoIconWidth()),
      h("span", { cls: "wall-count", text: String(d.rows), attrs: { "aria-hidden": "true" } }),
    );
  }

  // Os botões de linhas, num grupo com o rótulo "linhas" (o leitor de tela lê o grupo "Linhas").
  function densityGroup(densities: DensityItem[]): HTMLElement | null {
    if (densities.length === 0) return null;
    return h(
      "div",
      { cls: "wall-group", attrs: { role: "group", "aria-label": "Linhas" } },
      h("span", { cls: "wall-group-label", text: "linhas", attrs: { "aria-hidden": "true" } }),
      ...densities.map(densityButton),
    );
  }

  // Destaque: o 1º quadro em 2×2. Ligar só com espaço para ele nesta tela; desligar, sempre. Desligado, ele
  // diz o motivo no title e num aviso ao tocar (aria-disabled, não disabled: continua no Tab, e o toque, que
  // não tem title, também lê o motivo).
  function featureButton(f: { on: boolean; target: string | null }, why: string): HTMLElement {
    const target = f.target;
    return h(
      "button",
      {
        cls: "wall-preset wall-feature",
        attrs: {
          type: "button",
          "aria-pressed": String(f.on),
          title: target === null && why !== "" ? why : "Destaque: o 1º quadro em tamanho 2×2",
          ...(target === null ? { "aria-disabled": "true" } : {}),
        },
        on: {
          click: () => {
            if (target !== null) choose(target);
            else if (why !== "") showToast(why, { ms: 4000 });
          },
        },
      },
      miniIcon({ id: "", name: "", cols: 3, rows: 2, merges: [{ r: 0, c: 0, h: 2, w: 2 }] }),
      h("span", { cls: "wall-count", text: "Destaque" }),
    );
  }

  function deleteButton(m: WallLayout): HTMLElement {
    return h(
      "button",
      {
        cls: "wall-del",
        attrs: { type: "button", "aria-label": `Apagar layout ${m.name}`, title: `Apagar layout ${m.name}` },
        on: { click: () => void removeLayout(m) },
      },
      glyph(ICON_CLOSE, "tile-ic"),
    );
  }

  // Repinta a barra só quando algo visível mudou: repintar a cada poll desfaria um toque.
  function renderBar(lay: WallLayout | null, total: number, paused: number, outside: number): void {
    const stored = chosen();
    const ab = doc && stored ? autoBar(doc.presets, stored, concrete) : { densities: [], feature: null };
    const key = JSON.stringify({
      cur: lay ? [lay.id, lay.cols, lay.rows, lay.merges.length] : "",
      dens: ab.densities.map((d) => [d.target, d.shown.cols, d.shown.rows, d.shown.merges.length, d.pressed]),
      feat: ab.feature,
      featWhy: stored ? featureOffReason(doc?.presets ?? [], stored, concrete) : "",
      fit: usedSlots(),
      icon: autoIconWidth(),
      presets: doc?.presets.map((p) => [p.id, p.name]) ?? [],
      layouts: doc?.layouts.map((p) => [p.id, p.name]) ?? [],
      loadErr,
      noteErr,
      total,
      paused,
      outside,
    });
    if (key === barKey) return;
    barKey = key;
    const items: HTMLElement[] = [];
    if (doc) {
      const fit = fitButton(lay);
      if (fit) items.push(fit);
      const dens = densityGroup(ab.densities);
      if (dens) {
        if (items.length > 0) items.push(h("span", { cls: "wall-sep", attrs: { "aria-hidden": "true" } }));
        items.push(dens);
      }
      if (ab.feature) {
        if (items.length > 0) items.push(h("span", { cls: "wall-sep", attrs: { "aria-hidden": "true" } }));
        items.push(featureButton(ab.feature, stored ? featureOffReason(doc.presets, stored, concrete) : ""));
      }
      for (const p of doc.presets) if (p.auto !== true) items.push(presetButton(p, false, lay));
      for (const m of doc.layouts) items.push(presetButton(m, true, lay), deleteButton(m));
    }
    // A nota conta o que há na tela, não o que a grade poderia ter: "6 de 9 quadros" quando sobra
    // quadro vazio, "6 quadros" quando preenche.
    const used = lastDescs.reduce((n, d) => (d.kind === "empty" ? n : n + 1), 0);
    const cells = total === used ? `${total} ${total === 1 ? "quadro" : "quadros"}` : `${used} de ${total} quadros`;
    const counts =
      cells +
      (outside > 0 ? ` · ${outside} fora ${lay?.auto === true ? "desta tela" : "do layout"}` : "") +
      (paused > 0 ? ` · ${paused} pausados` : "");
    const note = loadErr || noteErr || (doc ? counts : "");
    if (noteEl.textContent !== note) noteEl.textContent = note;
    const after: HTMLElement[] = [];
    if (loadErr) {
      after.push(h("button", { cls: "btn", text: "Tentar de novo", attrs: { type: "button" }, on: { click: () => void load() } }));
    }
    if (doc) {
      after.push(
        h(
          "button",
          { cls: "btn wall-new-btn", attrs: { type: "button" }, on: { click: () => void startEdit() } },
          glyph(ICON_PLUS, "btn-ic"),
          "Personalizado",
        ),
      );
    }
    // A nota fica no lugar dela (região viva); o que vem antes e depois é refeito.
    replaceAround(bar, noteEl, items, after);
    syncBarStop();
  }

  function clearButton(i: number): HTMLElement {
    return h(
      "button",
      {
        cls: "tile-x",
        attrs: { type: "button", "aria-label": "Tirar do mural", title: "Tirar do mural" },
        on: {
          click: (e) => {
            e.stopPropagation();
            clearAt(i);
          },
        },
      },
      glyph(ICON_CLOSE, "tile-ic"),
    );
  }

  function zoomButton(i: number): HTMLElement {
    return h(
      "button",
      {
        cls: "tile-zoom",
        attrs: { type: "button", "aria-label": "Ampliar", title: "Ampliar" },
        on: {
          click: (e) => {
            // Sem propagar: o clique do quadro focaria um terminal que já está escondido.
            e.stopPropagation();
            zoomTile(i);
          },
        },
      },
      glyph(ICON_EXPAND, "tile-ic"),
    );
  }

  // ⋯ do quadro: o mesmo menu da tarefa (Pôr/Tirar do Mural, Arquivar, Encerrar…). Lê o estado mais novo.
  function moreButton(i: number, d: Desc): HTMLElement {
    const b = h("button", {
      cls: "tile-more",
      attrs: { type: "button", "aria-label": `Ações da tarefa ${d.title}`, title: `Ações da tarefa ${d.title}` },
      on: {
        click: (e) => {
          e.stopPropagation();
          const cur = lastDescs[i];
          const found = cur?.tab ? findSession(lastViews, cur.tab) : null;
          if (found) opts.onMenu(found.view, found.view.sessions[found.index]);
        },
      },
    });
    b.append(glyph(ICON_MORE, "tile-ico"));
    return b;
  }

  function tileBody(i: number, d: Desc, term: TileTerm | undefined, hint: boolean): HTMLElement {
    if (d.kind === "live" && term) {
      return h("div", { cls: "tile-body" }, term.el, h("div", { cls: "tile-shield" }));
    }
    if (d.kind === "interrupted" && d.view && d.session) {
      return h(
        "div",
        { cls: "tile-body" },
        h("p", { cls: "tile-msg", text: d.msg, attrs: { role: "status" } }),
        h(
          "div",
          { cls: "tile-msg-actions" },
          h("button", {
            cls: "btn primary",
            text: "Reabrir…",
            attrs: { type: "button" },
            on: {
              click: (e) => {
                e.stopPropagation();
                // Lê o estado mais novo do quadro, não o da construção.
                const cur = lastDescs[i];
                if (cur?.view && cur.session) opts.onInterrupted(cur.view, cur.session);
              },
            },
          }),
          h("button", {
            cls: "btn",
            text: "Ações…",
            attrs: { type: "button" },
            on: {
              click: (e) => {
                e.stopPropagation();
                const cur = lastDescs[i];
                if (cur?.view && cur.session) opts.onMenu(cur.view, cur.session);
              },
            },
          }),
        ),
      );
    }
    if (d.kind === "offline" && d.view?.error && opts.onReconnect) {
      return h(
        "div",
        { cls: "tile-body" },
        h("p", { cls: "tile-msg", text: d.msg, attrs: { role: "status" } }),
        h("button", {
          cls: "btn",
          text: "Reconectar",
          attrs: { type: "button" },
          on: {
            click: (e) => {
              e.stopPropagation();
              const cur = lastDescs[i];
              if (cur?.view) opts.onReconnect?.(cur.view.workspace.alias);
            },
          },
        }),
      );
    }
    // O convite a arrastar se diz uma vez só por grade: repetido em cada quadro vazio, o herói
    // vira um quadro de instruções. Os outros quadros vazios são só a moldura discreta. Quadro com
    // tarefa (pausado, sem conexão) mostra sempre a mensagem dele.
    const say = d.msg !== "" && (d.kind !== "empty" || hint);
    return h("div", { cls: "tile-body" }, say ? h("p", { cls: "tile-msg", text: d.msg, attrs: { role: "status" } }) : null);
  }

  function tileLabel(i: number, d: Desc): string {
    const n = i + 1;
    if (d.kind === "empty") return opts.onPickEmpty ? `Quadro ${n} vazio — escolher ou criar tarefa` : `Quadro ${n} vazio`;
    if (d.kind === "paused") return `Quadro ${n} pausado: ${withMachine(d.title, d.machine)}`;
    return `Quadro ${n}: ${withMachine(d.title, d.machine)}`;
  }

  function tileEl(rect: WallRect, i: number, d: Desc, hint: boolean): HTMLElement {
    const empty = d.kind === "empty";
    const pickable = empty && opts.onPickEmpty !== undefined;
    const term = d.kind === "live" && d.tab ? terms.get(slotKey(d.tab)) : undefined;
    const tile = h("div", {
      cls: empty ? "tile tile-empty" : "tile",
      attrs: {
        "data-tile": String(i),
        tabindex: "0",
        role: pickable ? "button" : "group",
        "aria-label": tileLabel(i, d),
        ...(pickable ? { title: `Escolher ou criar tarefa no quadro ${i + 1}` } : {}),
      },
    });
    tile.style.gridArea = gridArea(rect);
    tile.dataset.state = d.state; // para trocar o ícone só quando o estado muda
    if (!empty) {
      const canMove = d.tab !== null && !d.tab.wsId.startsWith("ext:");
      tile.append(
        h(
          "div",
          {
            cls: canMove ? "tile-head is-draggable" : "tile-head",
            ...(canMove && d.tab ? { attrs: { "data-ws": d.tab.wsId, "data-sid": d.tab.sid, title: "Arrastar para mover quadro (Kanban)" } } : {}),
          },
          canMove ? glyph(ICON_GRIP, "tile-grip") : null,
          stateIcon(d.state),
          whereEl("tile-title", d.title, d.machine),
          zoomable(d) ? zoomButton(i) : null,
          d.tab !== null && findSession(lastViews, d.tab) !== null ? moreButton(i, d) : null,
          clearButton(i),
        ),
      );
    }
    tile.append(tileBody(i, d, term, hint));

    // Clique: quadro vazio abre o seletor; com terminal, foca o terminal; sem, foca o próprio quadro.
    tile.addEventListener("click", () => {
      if (pickable) opts.onPickEmpty?.(i);
      else if (term) term.focus();
      else tile.focus();
    });
    // Duplo clique no cabeçalho ou no corpo amplia (zoomTile vê se o quadro é ampliável); botões ficam de fora.
    tile.addEventListener("dblclick", (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || t.closest("button") || !t.closest(".tile-head, .tile-body")) return;
      zoomTile(i);
    });
    tile.addEventListener("keydown", (e) => {
      if (e.target !== tile) return;
      if (e.ctrlKey && e.shiftKey && !empty && d.tab !== null && !d.tab.wsId.startsWith("ext:")) {
        const delta =
          e.key === "ArrowLeft" ? -1
          : e.key === "ArrowRight" ? 1
          : e.key === "ArrowUp" ? -gridCols
          : e.key === "ArrowDown" ? gridCols
          : 0;
        if (delta !== 0) {
          e.preventDefault();
          const occ = lastDescs.map((x) => x.kind !== "empty");
          const fitMode = isFitId(layoutId);
          const nextIdx = clampKanbanTarget(occ, i, i + delta, fitMode);
          if (nextIdx !== i && change({ kind: "move", tab: d.tab, tile: nextIdx })) {
            apply(lastViews);
            opts.onChange();
            const moved = grid.querySelector<HTMLElement>(`[data-tile="${nextIdx}"]`);
            moved?.focus();
            noteEl.textContent = `Quadro movido para posição ${nextIdx + 1}`;
          }
          return;
        }
      }
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      if (pickable) opts.onPickEmpty?.(i);
      else if (term) term.focus();
      else tile.focus();
    });
    tile.addEventListener("focusin", () => tile.classList.add("focus"));
    tile.addEventListener("focusout", (e: FocusEvent) => {
      const next = e.relatedTarget;
      if (!(next instanceof Node) || !tile.contains(next)) tile.classList.remove("focus");
    });
    return tile;
  }

  // Refaz a grade. Se o foco estava num quadro (ou no terminal dele), volta para o mesmo quadro.
  function renderGrid(lay: WallLayout | null, tiles: WallRect[], descs: Desc[]): void {
    const focus = focusedTile();
    curTiles = tiles;
    if (lay) {
      gridCols = lay.cols;
      gridRows = lay.rows;
      loadWeightsFor(lay);
      grid.style.gridTemplateColumns = weightsCss(colWeights);
      grid.style.gridTemplateRows = weightsCss(rowWeights);
      gridRatioMin = isFitId(lay.id) ? FIT_RATIO_MIN : CELL_RATIO_MIN;
      fitGrid();
    }
    // O convite a arrastar aparece no primeiro quadro vazio; os demais ficam só com a moldura.
    const firstEmpty = descs.findIndex((d) => d.kind === "empty");
    grid.replaceChildren(...tiles.map((t, i) => tileEl(t, i, descs[i], i === firstEmpty)));
    renderSashes();
    if (focus) {
      const next = grid.querySelector<HTMLElement>(`[data-tile="${focus.index}"]`);
      if (!next) return;
      const d = descs[focus.index];
      const term = d?.kind === "live" && d.tab ? terms.get(slotKey(d.tab)) : undefined;
      if (focus.onTerm) {
        // Só volta ao terminal se ele tinha o foco. Nunca cai nele por causa de um botão.
        if (term) term.focus();
        else next.focus();
      } else if (focus.control) {
        (next.querySelector<HTMLElement>(`.${focus.control}`) ?? next).focus();
      } else {
        next.focus();
      }
    }
  }

  // Quadro com o foco do teclado, se houver. onTerm: o foco está dentro do terminal (.tile-term).
  // control: classe do botão do quadro que tinha o foco (× ou Reabrir), para voltar a ele.
  function focusedTile(): { index: number; onTerm: boolean; control: string | null } | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !grid.contains(active)) return null;
    const tile = active.closest<HTMLElement>(".tile");
    if (!tile) return null;
    const onTerm = active.closest(".tile-term") !== null;
    const isTile = tile === active;
    const control = !onTerm && !isTile ? active.className.split(" ")[0] || null : null;
    return { index: Number(tile.dataset.tile), onTerm, control };
  }

  // Título, estado e mensagem de cada quadro, sem refazer a grade: o terminal não se move.
  function updateTiles(descs: Desc[]): void {
    descs.forEach((d, i) => {
      const el = grid.querySelector<HTMLElement>(`[data-tile="${i}"]`);
      if (!el) return;
      el.setAttribute("aria-label", tileLabel(i, d));
      const title = el.querySelector<HTMLElement>(".tile-title");
      if (title) setWhere(title, d.title, d.machine);
      if (el.dataset.state !== d.state) {
        el.dataset.state = d.state;
        const head = el.querySelector(".tile-head");
        head?.querySelector(".state-icon")?.replaceWith(stateIcon(d.state));
      }
      const msg = el.querySelector<HTMLElement>(".tile-msg");
      if (msg) msg.textContent = d.msg;
    });
  }

  // Os terminais que existem: os das sessões ao vivo com o Mural na tela, nenhum com ele escondido
  // (wall-rebuild.termKeysWanted). Cada TileTerm é um xterm com buffer e, ao vivo, um socket.
  function syncTerms(liveKeys: string[]): void {
    const wanted = termKeysWanted(active, liveKeys);
    for (const [key, term] of terms) {
      if (!wanted.has(key)) {
        term.dispose();
        terms.delete(key);
      }
    }
  }

  // Mural fora da tela (outra aba): sem terminais e sem grade pintada, o que libera até 16 xterm e os sockets
  // deles (antes ficavam guardados sem uso, e a volta fazia term.reset() de qualquer jeito). As chaves voltam
  // ao zero, então a próxima apply com o Mural na tela refaz grade, quadros e barra, com terminais novos.
  function release(): void {
    syncTerms([]);
    if (structKey !== "") grid.replaceChildren();
    structKey = "";
    contentKey = "";
    barKey = "";
    lastDescs = [];
    renderZoom();
  }

  // Snapshot textual das últimas 4 linhas visíveis não-vazias do xterm (ou mensagem do quadro).
  function cardSnippet(tileEl: HTMLElement, d: Desc): string {
    if (d.kind === "live") {
      const rowEls = Array.from(tileEl.querySelectorAll<HTMLElement>(".xterm-rows > div"));
      const lines = rowEls.map((r) => (r.textContent ?? "").replace(/\s+$/, "")).filter((l) => l.trim() !== "");
      if (lines.length > 0) return lines.slice(-4).join("\n");
    }
    return d.msg !== "" ? d.msg : "Terminal ao vivo";
  }

  function clearFlipStyles(ks: KanbanSession): void {
    for (const t of ks.flipTimers) clearTimeout(t);
    ks.flipTimers = [];
    for (const n of ks.origNodes) {
      n.style.transition = "";
      n.style.transform = "";
      n.style.transformOrigin = "";
    }
  }

  function hitKanbanTarget(ks: KanbanSession, x: number, y: number): number {
    for (let i = 0; i < ks.origRects.length; i++) {
      const r = ks.origRects[i];
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i;
    }
    const gr = grid.getBoundingClientRect();
    if (x < gr.left || x > gr.right || y < gr.top || y > gr.bottom) return ks.curTarget;
    let best = ks.curTarget;
    let bestDist = Infinity;
    for (let i = 0; i < ks.origRects.length; i++) {
      const r = ks.origRects[i];
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best;
  }

  function applyKanbanFlip(ks: KanbanSession, nextTarget: number): void {
    clearFlipStyles(ks);
    const before = ks.origNodes.map((n) => n.getBoundingClientRect());
    const order = kanbanReorderIndices(ks.occupied, ks.fromIdx, nextTarget, ks.fitMode);
    for (let slotIdx = 0; slotIdx < order.length; slotIdx++) {
      ks.origNodes[order[slotIdx]].style.gridArea = ks.origAreas[slotIdx];
    }
    ks.curTarget = nextTarget;
    if (reducedMotion()) return;
    const moved: HTMLElement[] = [];
    for (let i = 0; i < ks.origNodes.length; i++) {
      if (i === ks.fromIdx) continue;
      const n = ks.origNodes[i];
      const after = n.getBoundingClientRect();
      const dx = before[i].left - after.left;
      const dy = before[i].top - after.top;
      const sx = after.width > 0 ? before[i].width / after.width : 1;
      const sy = after.height > 0 ? before[i].height / after.height : 1;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) continue;
      n.style.transition = "none";
      n.style.transformOrigin = "0 0";
      n.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
      moved.push(n);
    }
    if (moved.length === 0) return;
    // Reflow único antes de ligar as transições GPU (técnica FLIP).
    void grid.offsetHeight;
    for (const n of moved) {
      n.style.transition = "transform 220ms var(--ease-out)";
      n.style.transform = "";
      const timer = setTimeout(() => {
        n.style.transition = "";
        n.style.transformOrigin = "";
      }, 260);
      ks.flipTimers.push(timer);
    }
  }

  function kanbanBegin(t: Tab, x: number, y: number): boolean {
    if (!active || zoom !== null || editor !== null || kanban !== null) return false;
    const key = slotKey(t);
    const fromIdx = lastDescs.findIndex((d) => d.tab !== null && slotKey(d.tab) === key);
    if (fromIdx < 0) return false;
    const origNodes: HTMLElement[] = [];
    for (let i = 0; i < lastDescs.length; i++) {
      const n = grid.querySelector<HTMLElement>(`[data-tile="${i}"]`);
      if (!n) return false;
      origNodes.push(n);
    }
    const origRects = origNodes.map((n) => n.getBoundingClientRect());
    const origAreas = origNodes.map((n) => n.style.gridArea);
    const occupied = lastDescs.map((d) => d.kind !== "empty");
    const srcRect = origRects[fromIdx];
    const desc = lastDescs[fromIdx];
    const cardW = Math.round(Math.max(240, Math.min(srcRect.width * 0.62, 360)));
    const cardH = Math.round(Math.max(112, Math.min(srcRect.height * 0.42, 176)));
    const grabX = Math.max(24, Math.min(cardW - 24, x - srcRect.left));
    const grabY = Math.min(28, Math.max(12, y - srcRect.top));

    const head = h(
      "div",
      { cls: desc.state === "waiting" ? "kanban-card-head is-waiting" : "kanban-card-head" },
      stateIcon(desc.state),
      whereEl("tile-title", desc.title, desc.machine),
    );
    const body = h("pre", { cls: "kanban-card-body", text: cardSnippet(origNodes[fromIdx], desc) });
    const card = h("div", { cls: "kanban-card", attrs: { "aria-hidden": "true" } }, head, body);
    card.style.width = `${cardW}px`;
    card.style.height = `${cardH}px`;
    const rot = reducedMotion() ? "" : " rotate(1.2deg)";
    card.style.transform = `translate3d(${Math.round(x - grabX)}px, ${Math.round(y - grabY)}px, 0)${rot}`;
    document.body.append(card);

    origNodes[fromIdx].classList.add("kanban-placeholder");
    document.body.classList.add("kanban-dragging");
    kanbanPendingApply = false;
    kanban = {
      tab: t,
      fromIdx,
      curTarget: fromIdx,
      origNodes,
      origRects,
      origAreas,
      occupied,
      fitMode: isFitId(layoutId),
      card,
      grabX,
      grabY,
      cardW,
      cardH,
      flipTimers: [],
    };
    return true;
  }

  function kanbanMove(x: number, y: number): void {
    const ks = kanban;
    if (!ks) return;
    const rot = reducedMotion() ? "" : " rotate(1.2deg)";
    ks.card.style.transform = `translate3d(${Math.round(x - ks.grabX)}px, ${Math.round(y - ks.grabY)}px, 0)${rot}`;
    const hit = hitKanbanTarget(ks, x, y);
    const nextTarget = clampKanbanTarget(ks.occupied, ks.fromIdx, hit, ks.fitMode);
    if (nextTarget !== ks.curTarget) applyKanbanFlip(ks, nextTarget);
  }

  function settleCardAndRemove(ks: KanbanSession, destIdx: number): void {
    const card = ks.card;
    if (reducedMotion()) {
      card.remove();
      return;
    }
    const r = ks.origRects[destIdx] ?? ks.origRects[ks.fromIdx];
    const tx = Math.round(r.left + (r.width - ks.cardW) / 2);
    const ty = Math.round(r.top + Math.min(24, (r.height - ks.cardH) / 2));
    card.classList.add("is-settling");
    void card.offsetHeight;
    card.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(0.96)`;
    card.style.opacity = "0";
    setTimeout(() => card.remove(), 180);
  }

  function kanbanCommit(): void {
    const ks = kanban;
    if (!ks) return;
    kanban = null;
    clearFlipStyles(ks);
    ks.origNodes[ks.fromIdx]?.classList.remove("kanban-placeholder");
    document.body.classList.remove("kanban-dragging");
    settleCardAndRemove(ks, ks.curTarget);
    const changed = ks.curTarget !== ks.fromIdx && change({ kind: "move", tab: ks.tab, tile: ks.curTarget });
    if (changed || kanbanPendingApply) {
      kanbanPendingApply = false;
      apply(lastViews);
      if (changed) opts.onChange();
    }
  }

  function kanbanCancel(): void {
    const ks = kanban;
    if (!ks) return;
    if (ks.curTarget !== ks.fromIdx) {
      applyKanbanFlip(ks, ks.fromIdx);
    }
    const restoreTimers = ks.flipTimers;
    ks.flipTimers = [];
    kanban = null;
    ks.origNodes[ks.fromIdx]?.classList.remove("kanban-placeholder");
    document.body.classList.remove("kanban-dragging");
    ks.card.remove();
    const finish = (): void => {
      for (const n of ks.origNodes) {
        n.style.transition = "";
        n.style.transform = "";
        n.style.transformOrigin = "";
      }
      if (kanbanPendingApply) {
        kanbanPendingApply = false;
        apply(lastViews);
      }
    };
    if (restoreTimers.length === 0 || reducedMotion()) {
      clearFlipStyles(ks);
      finish();
    } else {
      setTimeout(finish, 240);
    }
  }

  // Pinta o mural com o estado atual: quadros ao vivo (TileTerm), grade e barra.
  function apply(vs: WorkspaceView[]): void {
    if (!active) {
      // A liberação de sockets/xterms ocorre após o grace period agendado em setActive(false).
      return;
    }
    if (kanban !== null) {
      kanbanPendingApply = true;
      return;
    }
    // Tamanho da grade antes de qualquer quadro medir: sem isso o quadro pode ler uma área antiga.
    fitGrid();
    const lay = current();
    const tiles = lay ? tilesOf(lay) : [];
    const mask = liveMask(slots, tiles.length);
    const descs = tiles.map((_, i) => describe(i < slots.length ? slots[i] : null, !mask[i], vs));

    const liveKeys: string[] = [];
    const on = !hiddenLong;
    for (const d of descs) {
      const tab = d.tab;
      const session = d.session;
      if (d.kind !== "live" || tab === null || session === null) continue;
      const key = slotKey(tab);
      liveKeys.push(key);
      let term = terms.get(key);
      if (!term) {
        term = createTileTerm({ tab, queue, storage: opts.storage, onGone: () => opts.refresh(), onShortcut: opts.onShortcut });
        terms.set(key, term);
      }
      term.setLabel(d.title);
      // A sessão ampliada fica com o terminal normal: o quadro dela não anexa (o tamanho não é dele).
      term.setLive(on && (zoom === null || slotKey(zoom) !== key));
    }
    syncTerms(liveKeys);

    // A grade só é refeita quando muda a estrutura (layout, sessão em cada quadro, tipo do quadro).
    // Título, estado e mensagem são atualizados no lugar.
    lastDescs = descs;
    const sk = structureKey(lay?.cols ?? 0, lay?.rows ?? 0, tiles, descs);
    const ck = JSON.stringify(descs.map((d) => [d.title, d.machine, d.state, d.msg]));
    if (sk !== structKey) {
      structKey = sk;
      renderGrid(lay, tiles, descs);
    } else if (ck !== contentKey) {
      updateTiles(descs);
    }
    contentKey = ck;
    // Sessões nos quadros depois do último desta tela (a lista é a mesma em todo aparelho).
    const outside = slots.slice(tiles.length).filter((x) => x !== null).length;
    renderBar(lay, tiles.length, descs.filter((d) => d.kind === "paused").length, outside);
    renderZoom();
  }

  // Tarefas recém-criadas entram no primeiro quadro livre quando a lista passa a trazê-las. Layout fixo
  // cheio: não entram (a tarefa abre só na aba). Ajustar: sempre há lugar, a grade cresce.
  function placeWaiting(vs: WorkspaceView[]): void {
    if (waiting.length === 0) return;
    const now = Date.now();
    const keep: { tab: Tab; at: number; tile?: number }[] = [];
    let changed = false;
    for (const w of waiting) {
      // Gravada como "próximo quadro livre", ou no quadro específico pedido em Nova tarefa no quadro.
      if (findSession(vs, w.tab)) {
        if (w.tile !== undefined) {
          const at = w.tile < slots.length ? slots[w.tile] : null;
          changed = change({ kind: "put", tab: w.tab, tile: w.tile, over: at === null ? null : slotKey(at) }) || changed;
        } else {
          changed = change({ kind: "place", tab: w.tab }) || changed;
        }
      } else if (now - w.at < NEW_TASK_WAIT_MS) keep.push(w);
    }
    waiting = keep;
    if (!changed) return;
    // Depois da pintura em curso: o menu lê onWallKeys() antes de sync() e mostraria o glifo atrasado.
    queueMicrotask(() => opts.onChange());
  }

  // A tarefa no quadro tile (arrastar, ou "Pôr no Mural…"): quem estava lá sai; quem já estava noutro quadro troca.
  // A gravação leva quem a pessoa viu no quadro (over), para tirar a tarefa certa se o motor mudou.
  function putTab(t: Tab, tile: number): void {
    if (!doc) return;
    const at = tile < slots.length ? slots[tile] : null;
    if (!change({ kind: "put", tab: t, tile, over: at === null ? null : slotKey(at) })) return;
    apply(lastViews);
    opts.onChange();
  }

  // Página escondida: até HIDDEN_CLOSE_MS os quadros seguem como estavam; depois todos se desconectam.
  // Ao voltar, apply religa (o quadro só abre socket com a página visível).
  function onVisibility(): void {
    if (hiddenTimer !== null) {
      clearTimeout(hiddenTimer);
      hiddenTimer = null;
    }
    if (document.visibilityState === "visible") {
      hiddenLong = false;
      apply(lastViews);
      reload();
      return;
    }
    hiddenTimer = setTimeout(() => {
      hiddenTimer = null;
      hiddenLong = true;
      apply(lastViews);
    }, HIDDEN_CLOSE_MS);
  }
  document.addEventListener("visibilitychange", onVisibility);
  // Voltar à janela também relê: outro aparelho (ou outra aba) pode ter mudado o Mural enquanto isso.
  globalThis.addEventListener("focus", () => reload());

  // Lê o mural do motor. quiet: a releitura ao voltar à página; com o Mural já na tela, uma falha não troca a
  // grade pelo erro (a próxima gravação relê de qualquer jeito e diz se não salvou).
  async function read(quiet: boolean): Promise<void> {
    const before = { layoutId, slots };
    const r = await sync.read();
    if (r.kind === "failed") {
      if (!quiet || doc === null) loadErr = `Mural indisponível: ${errorText(r.error)}`;
      apply(lastViews);
      return;
    }
    readChosen();
    loadErr = "";
    mirror();
    // Mural ainda no a2 de fábrica, com tarefas, e nenhuma escolha vista neste aparelho: passa ao Ajustar, que
    // preenche a tela, e grava (só se o motor ainda estiver no a2 na hora de gravar). Gravado (ou com outro
    // layout salvo), conta como escolha: um "2 linhas" escolhido depois fica, em todos os aparelhos que já
    // viram a troca.
    if (fitByDefault(layoutId, slots.some((s) => s !== null), chosenHere)) {
      change({ kind: "layout", id: FIT_ID, from: FALLBACK_LAYOUT.id });
    }
    if (layoutId !== FALLBACK_LAYOUT.id) markChosen();
    const d = sync.doc();
    const id = d ? resolveLayout(d.presets, d.layouts, layoutId).id : layoutId;
    if (id !== layoutId) change({ kind: "layout", id, from: layoutId });
    // Ajustar salvo com buraco (disposição de antes desta regra): a tela já mostra sem buraco; grava assim.
    if (d && !sameWall(applyIntents(d.wall, [], ctxOf(d)), d.wall)) sync.enqueue({ kind: "settle" });
    // Mudança que não gravou antes (sem conexão) ou a arrumação acima: grava agora, sobre esta leitura.
    if (sync.pending() > 0) scheduleSave();
    repaint(!sameWall({ layoutId, slots }, before));
  }

  function load(): Promise<void> {
    started = true;
    return read(false);
  }

  // Releitura ao voltar à página ou à janela: só depois da primeira carga, e uma de cada vez (visibilitychange
  // e focus chegam juntos). Quadro que não mudou não é repintado (apply compara as chaves).
  function reload(): void {
    if (!started || reloading) return;
    reloading = true;
    void read(true).finally(() => {
      reloading = false;
    });
  }

  // Fase de captura: o clique que chega logo após ampliar ou voltar não alcança o botão novo embaixo do ponteiro.
  const blockPointer = (e: Event): void => {
    if (!blocksPointer(e.type, Date.now(), blockedUntil)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener("click", blockPointer, true);
  document.addEventListener("dblclick", blockPointer, true);

  // Esc volta do ampliado só com o foco fora do terminal e sem diálogo (wall-input.escLeavesZoom).
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const inTerm = !!document.activeElement?.closest(".term-screen");
    if (!escLeavesZoom(zoom !== null, !!document.querySelector("dialog[open]"), inTerm)) return;
    e.preventDefault();
    unzoom();
  });

  return {
    gridEl: grid,
    load,
    setActive(on) {
      active = on;
      if (on) {
        if (releaseTimer !== null) {
          clearTimeout(releaseTimer);
          releaseTimer = null;
        }
      } else {
        zoom = null; // outra aba: sai do ampliado
        if (editor !== null) {
          editor.close();
          editor = null;
          bar.hidden = false;
          fit.hidden = false;
        }
        if (releaseTimer === null) {
          releaseTimer = setTimeout(() => {
            releaseTimer = null;
            if (!active) release();
          }, WALL_IDLE_RELEASE_MS);
        }
      }
      section.hidden = !on || zoom !== null;
    },
    openSplit(left, right) {
      if (!doc) return;
      if (!isFitId(layoutId)) change({ kind: "layout", id: FIT_ID });
      const at0 = slots[0] ?? null;
      const at1 = slots[1] ?? null;
      change({ kind: "put", tab: left, tile: 0, over: at0 === null ? null : slotKey(at0) });
      const nextAt1 = slots[1] ?? at1;
      change({ kind: "put", tab: right, tile: 1, over: nextAt1 === null ? null : slotKey(nextAt1) });
      opts.onChange();
    },
    sync(views, listedAt) {
      lastViews = views;
      if (doc) {
        placeWaiting(views);
        // Tarefa que acabou sai do Mural. Só com listagem pedida depois da última leitura do mural: a leitura
        // pode ter trazido uma tarefa nova de outro aparelho que uma listagem mais velha não tem.
        if (pruneReady(listedAt, sync.readAt())) {
          const ended = endedKeys(slots, views);
          if (ended.length > 0) change({ kind: "prune", keys: ended });
        }
      }
      // Sessão ampliada que sumiu da lista (com a lista e o workspace sem erro): volta ao mural.
      // Depois da pintura, por isso na microtarefa.
      const z = zoom;
      if (z !== null && views.length > 0) {
        const ws = views.find((v) => v.workspace.id === z.wsId);
        if (!ws?.error && !findSession(views, z)) {
          queueMicrotask(() => {
            if (zoom === z) unzoom();
          });
        }
      }
      apply(views);
    },
    drop: putTab,
    kanbanBegin,
    kanbanMove,
    kanbanCommit,
    kanbanCancel,
    put: putTab,
    take(t) {
      if (change({ kind: "take", tab: t })) opts.onChange();
    },
    ready: () => doc !== null,
    hasSlots: () => usedSlots() > 0,
    has(t) {
      const key = slotKey(t);
      return slots.some((x) => x !== null && slotKey(x) === key);
    },
    frames() {
      const lay = current();
      const count = lay ? tilesOf(lay).length : 0;
      const fit = isFitId(layoutId);
      const tiles = Array.from({ length: count }, (_, i) => {
        const slot = i < slots.length ? slots[i] : null;
        if (slot === null) return null;
        const info = tabInfo(lastViews, slot);
        return { title: info.title, machine: info.machine };
      });
      return { count, fit, free: nextTile(slots, count, fit), tiles };
    },
    placeNew(t, tile) {
      waiting.push({ tab: t, at: Date.now(), tile });
    },
    zoomed: () => zoom,
    editing: () => editor !== null,
    onWallKeys() {
      const lay = current();
      return lay ? keysOnWall(slots, tilesOf(lay).length) : new Set<string>();
    },
    reconnectAlias(alias) {
      if (!active) return;
      for (const [key, term] of terms) {
        const cut = key.indexOf("/");
        const wsId = cut >= 0 ? key.slice(0, cut) : key;
        const ws = lastViews.find((v) => v.workspace.id === wsId);
        if (ws?.workspace.alias === alias) term.reconnect();
      }
    },
  };
}
