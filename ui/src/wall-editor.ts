// Editor do layout personalizado: grade base 2..8 × 2..8 e junção de quadradinhos por arrasto.
// Toma o lugar da barra e da grade do mural (wall.ts esconde as duas). As regras são de wall-model.
import { createWallLayout, type WallLayout } from "./api";
import { confirmDialog } from "./choices";
import { errorText, field, h } from "./dom";
import { openDialog } from "./layout";
import { showToast } from "./toast";
import { clampKeys, editorKey, type EditorKeys } from "./wall-editor-keys";
import { startsDrag } from "./wall-input";
import {
  CUSTOM_MIN_SIDE,
  MAX_SIDE,
  cellFromPoint,
  clearMerges,
  dragPreview,
  gridArea,
  mergeAt,
  mergeRect,
  resizeBase,
  splitMerge,
  tileCount,
  tilesOf,
  type Cell,
} from "./wall-model";

export interface EditorOpts {
  host: HTMLElement; // section.wall: o editor toma o lugar da barra e da grade
  onSaved(l: WallLayout): void; // salvo no motor
  onClose(): void; // Cancelar ou Esc
}

const BAD_FLASH_MS = 600;
const NAME_MAX = 40;
const HINT = "Arraste sobre os quadradinhos, ou use Enter e as setas, para juntar";
// Por que "Separar" está desligado (title e aviso ao tocar: o toque não tem title).
const SPLIT_WHY = "Escolha uma junção primeiro: toque num quadradinho numerado, ou chegue nele com as setas e aperte Enter duas vezes.";
const SPLIT_TITLE = "Separar a junção escolhida";

interface Drag {
  rect: { r: number; c: number; h: number; w: number };
  text: string;
  ok: boolean;
}

export function openWallEditor(opts: EditorOpts): { close(): void } {
  let draft: WallLayout = { id: "", name: "", cols: 4, rows: 4, merges: [] };
  let sel: number | null = null; // junção selecionada (índice em draft.merges)
  let start: Cell | null = null; // célula do pointerdown do gesto em curso
  let drag: Drag | null = null; // prévia do arrasto, ou o flash vermelho de "não dá"
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let dlg: HTMLDialogElement | null = null;
  let closed = false;
  // Teclado: o cursor nos quadradinhos e, depois de Enter, o começo da seleção (wall-editor-keys).
  let keys: EditorKeys = { at: { r: 0, c: 0 }, anchor: null };

  let colsVal = draft.cols;
  let rowsVal = draft.rows;
  const colRead = h("span", { cls: "step-val", text: String(colsVal), attrs: { "aria-live": "polite" } });
  const rowRead = h("span", { cls: "step-val", text: String(rowsVal), attrs: { "aria-live": "polite" } });
  const makeStepper = (label: string, get: () => number, read: HTMLElement, onStep: (next: number) => void): { el: HTMLElement; sync(): void } => {
    const dec = h("button", { cls: "step-btn", text: "−", attrs: { type: "button", "aria-label": `Menos ${label}` } });
    const inc = h("button", { cls: "step-btn", text: "+", attrs: { type: "button", "aria-label": `Mais ${label}` } });
    const sync = (): void => {
      const v = get();
      read.textContent = String(v);
      dec.disabled = v <= CUSTOM_MIN_SIDE;
      inc.disabled = v >= MAX_SIDE;
    };
    dec.addEventListener("click", () => onStep(Math.max(CUSTOM_MIN_SIDE, get() - 1)));
    inc.addEventListener("click", () => onStep(Math.min(MAX_SIDE, get() + 1)));
    const el = h("span", { cls: "stepper", attrs: { role: "group", "aria-label": label } }, dec, read, inc);
    return { el, sync };
  };
  const colStep = makeStepper("Colunas", () => colsVal, colRead, (n) => setDraft(resizeBase(draft, n, rowsVal)));
  const rowStep = makeStepper("Linhas", () => rowsVal, rowRead, (n) => setDraft(resizeBase(draft, colsVal, n)));
  const count = h("span", { cls: "wall-note" });
  // aria-disabled, não disabled: continua no Tab e o motivo é lido (title no mouse, aviso no toque).
  const splitBtn = h("button", { cls: "btn", text: "Separar", attrs: { type: "button", title: SPLIT_WHY, "aria-disabled": "true" } });
  const clearBtn = h("button", { cls: "btn", text: "Limpar", attrs: { type: "button" } });
  const cancelBtn = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
  const saveBtn = h("button", { cls: "btn primary", text: "Salvar como…", attrs: { type: "button" } });
  const bar = h(
    "div",
    { cls: "wall-bar wed-bar", attrs: { role: "toolbar", "aria-label": "Editor do layout" } },
    h("span", { cls: "wall-note", text: "Grade base" }),
    colStep.el,
    h("span", { cls: "wall-note", text: "×" }),
    rowStep.el,
    count,
    splitBtn,
    clearBtn,
    cancelBtn,
    saveBtn,
  );
  const hint = h("p", { cls: "wed-hint", text: HINT, attrs: { id: "wed-hint" } });
  // O que o teclado faz, dito em voz: a posição do cursor, o tamanho da seleção, o resultado.
  const live = h("span", { cls: "sr-only", attrs: { role: "status", id: "wed-live" } });
  const grid = h("div", {
    cls: "wed-grid",
    attrs: {
      tabindex: "0",
      role: "group",
      "aria-label": "Quadradinhos do layout",
      "aria-describedby": "wed-hint wed-live",
    },
  });
  const root = h("div", { cls: "wall-editor" }, bar, hint, live, grid);
  opts.host.append(root);

  const say = (text: string): void => {
    live.textContent = text;
  };

  function cellAt(e: PointerEvent): Cell {
    return cellFromPoint(e.clientX, e.clientY, grid.getBoundingClientRect(), draft.cols, draft.rows);
  }

  function setDraft(l: WallLayout): void {
    draft = l;
    sel = null;
    keys = clampKeys(keys, l.cols, l.rows);
    paint();
  }

  function clearFlash(): void {
    if (flashTimer !== null) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
  }

  // Repinta grade e barra. Cada junção vira um div numerado; cada célula livre, um quadradinho.
  function paint(): void {
    grid.style.gridTemplateColumns = `repeat(${draft.cols}, 1fr)`;
    grid.style.gridTemplateRows = `repeat(${draft.rows}, 1fr)`;
    const items: HTMLElement[] = [];
    for (const t of tilesOf(draft)) {
      if (t.h === 1 && t.w === 1) {
        const cell = h("div", { cls: "wed-cell" });
        cell.style.gridArea = gridArea(t);
        items.push(cell);
      }
    }
    draft.merges.forEach((m, k) => {
      const win = h("div", { cls: k === sel ? "wed-win sel" : "wed-win", text: String(k + 1) });
      win.style.gridArea = gridArea(m);
      items.push(win);
    });
    // A prévia do arrasto (ou o flash vermelho) vale sobre a da seleção por teclado.
    const shown = drag ?? kbPreview();
    if (shown !== null) {
      const el = h("div", { cls: shown.ok ? "wed-drag" : "wed-drag bad", text: shown.text });
      el.style.gridArea = gridArea(shown.rect);
      items.push(el);
    }
    // O cursor do teclado: só aparece com o foco na grade (CSS).
    const cur = h("div", { cls: "wed-cursor" });
    cur.style.gridArea = gridArea({ r: keys.at.r, c: keys.at.c, h: 1, w: 1 });
    items.push(cur);
    grid.replaceChildren(...items);

    colsVal = draft.cols;
    rowsVal = draft.rows;
    colStep.sync();
    rowStep.sync();
    count.textContent = `${tileCount(draft)} quadros`;
    setSplitEnabled(sel !== null);
  }

  // Seleção por teclado: do começo marcado até o cursor. Só o começo (sem sair dele) mostra "início".
  function kbPreview(): Drag | null {
    if (keys.anchor === null) return null;
    const p = dragPreview(draft, keys.anchor, keys.at);
    return { rect: p.rect, text: p.text === "" ? "início" : p.text, ok: p.ok };
  }

  function setSplitEnabled(on: boolean): void {
    if (on) {
      splitBtn.removeAttribute("aria-disabled");
      splitBtn.title = SPLIT_TITLE;
    } else {
      splitBtn.setAttribute("aria-disabled", "true");
      splitBtn.title = SPLIT_WHY;
    }
  }

  let lastDragCell: Cell | null = null;
  grid.addEventListener("pointerdown", (e) => {
    if (!startsDrag(e.button, e.pointerType) || closed) return;
    clearFlash();
    drag = null;
    keys = { at: keys.at, anchor: null }; // o mouse assume: a seleção por teclado fica de lado
    start = cellAt(e);
    lastDragCell = start;
    try {
      grid.setPointerCapture(e.pointerId);
    } catch {
      // sem captura: o gesto segue enquanto o ponteiro estiver sobre a grade
    }
    paint();
  });

  grid.addEventListener("pointermove", (e) => {
    if (start === null) return;
    const b = cellAt(e);
    if (lastDragCell && lastDragCell.r === b.r && lastDragCell.c === b.c) return;
    lastDragCell = b;
    const p = dragPreview(draft, start, b);
    drag = p.text === "" ? null : { rect: p.rect, text: p.text, ok: p.ok };
    paint();
  });

  grid.addEventListener("pointerup", (e) => {
    if (start === null) return;
    const a = start;
    const b = cellAt(e);
    start = null;
    lastDragCell = null;
    drag = null;
    if (a.r === b.r && a.c === b.c) {
      const i = mergeAt(draft, b);
      sel = i === -1 ? null : i;
      paint();
      return;
    }
    const next = mergeRect(draft, a, b);
    if (next !== null) {
      setDraft(next);
      return;
    }
    flashBad(a, b);
  });

  // Não dá: a prévia fica vermelha por um instante e nada muda.
  function flashBad(a: Cell, b: Cell): void {
    const p = dragPreview(draft, a, b);
    drag = { rect: p.rect, text: p.text, ok: false };
    paint();
    flashTimer = setTimeout(() => {
      flashTimer = null;
      drag = null;
      paint();
    }, BAD_FLASH_MS);
  }

  grid.addEventListener("pointercancel", () => {
    start = null;
    lastDragCell = null;
    drag = null;
    paint();
  });

  // Teclado. Enter marca o começo, as setas estendem, Enter junta; Enter na mesma célula escolhe a junção
  // dali (como um clique); Esc larga a seleção (e então o Esc não fecha o editor).
  grid.addEventListener("keydown", (e) => {
    if (closed || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const from = keys;
    const step = editorKey(e.key, from, draft.cols, draft.rows);
    if (!step.handled) return;
    e.preventDefault();
    e.stopPropagation();
    clearFlash();
    drag = null;
    keys = step.st;
    const at = keys.at;
    const where = `linha ${at.r + 1}, coluna ${at.c + 1}`;
    switch (step.act) {
      case "start":
        say(`Começou em ${where}. Use as setas para estender e Enter para juntar; Esc cancela.`);
        paint();
        return;
      case "cancel":
        say("Seleção cancelada.");
        paint();
        return;
      case "pick": {
        const i = mergeAt(draft, at);
        sel = i === -1 ? null : i;
        say(i === -1 ? `${where}: nenhuma junção aqui.` : `Junção ${i + 1} escolhida. Separar fica disponível.`);
        paint();
        return;
      }
      case "merge": {
        const a = from.anchor;
        const next = a === null ? null : mergeRect(draft, a, at);
        if (a === null || next === null) {
          say("Não dá: cruza outra junção.");
          if (a !== null) flashBad(a, at);
          else paint();
          return;
        }
        say(`Juntou: ${tileCount(next)} quadros agora.`);
        setDraft(next);
        return;
      }
      default: {
        const p = from.anchor === null ? null : dragPreview(draft, from.anchor, at);
        say(p === null ? where : `${where}. ${p.text === "" ? "Início da seleção." : p.text}`);
        paint();
      }
    }
  });

  let confirmingClose = false;
  const requestClose = (): void => {
    if (closed || confirmingClose) return;
    if (draft.merges.length === 0) {
      opts.onClose();
      return;
    }
    confirmingClose = true;
    void confirmDialog("Descartar layout?", "As junções feitas ainda não foram salvas.", { ok: "Descartar" }).then((ok) => {
      confirmingClose = false;
      if (ok && !closed) opts.onClose();
    });
  };
  splitBtn.addEventListener("click", () => {
    if (sel === null) {
      showToast(SPLIT_WHY, { ms: 4000 });
      return;
    }
    setDraft(splitMerge(draft, sel));
    say("Junção separada.");
  });
  clearBtn.addEventListener("click", () => setDraft(clearMerges(draft)));
  cancelBtn.addEventListener("click", requestClose);
  saveBtn.addEventListener("click", () => openSaveDialog());

  // Esc fecha o editor só quando nenhum diálogo está aberto (o Esc do diálogo fecha o diálogo).
  function onKey(e: KeyboardEvent): void {
    if (e.key !== "Escape" || closed || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    requestClose();
  }
  document.addEventListener("keydown", onKey);

  function openSaveDialog(): void {
    const input = h("input", {
      // Sem required: nome vazio chega ao motor, que responde a mensagem dele (dê um nome ao layout).
      attrs: { type: "text", maxlength: String(NAME_MAX), autocomplete: "off", spellcheck: "false" },
    });
    const err = h("p", { cls: "msg danger line", attrs: { role: "alert" } });
    const cancel = h("button", { cls: "btn", text: "Cancelar", attrs: { type: "button" } });
    const save = h("button", { cls: "btn primary", text: "Salvar", attrs: { type: "submit" } });
    const form = h(
      "form",
      {
        cls: "cfg",
        on: {
          submit: async (e) => {
            e.preventDefault();
            err.textContent = "";
            save.disabled = true;
            try {
              const l = await createWallLayout({ name: input.value, cols: draft.cols, rows: draft.rows, merges: draft.merges });
              dlg?.close();
              opts.onSaved(l);
            } catch (ex) {
              err.textContent = errorText(ex);
              save.disabled = false;
            }
          },
        },
      },
      h("h2", { text: "Salvar layout" }),
      field("Nome do layout", input),
      err,
      h("div", { cls: "row-actions" }, cancel, save),
    );
    cancel.addEventListener("click", () => dlg?.close());
    dlg = openDialog(form);
    input.focus();
  }

  paint();

  return {
    close() {
      if (closed) return;
      closed = true;
      clearFlash();
      document.removeEventListener("keydown", onKey);
      dlg?.close();
      root.remove();
    },
  };
}
