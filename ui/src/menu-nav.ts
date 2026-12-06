// Teclado e foco da lista do menu (a árvore Por projeto e Por máquina, as listas Recentes e Não lidas). Saiu de
// sidebar.ts, que só monta as linhas. A lista toda é UMA parada de Tab: a linha do cursor tem tabindex 0 e as
// outras -1; as setas andam (regra em tree-keys.ts). As linhas é que recebem o foco; ⋯ e + ficam fora do Tab.
// Este módulo também é o dono do que o resto da tela sabe das linhas (o seletor da linha, a parada de Tab e a
// chave de foco data-fk): layout.ts o usa para devolver o foco depois de um diálogo, sem conhecer #ws-list.
import { nextIndex, type TreeRow } from "./tree-keys";

// Linhas navegáveis: treeitem (Por projeto, Por máquina) e option (Recentes, Não lidas).
export const ROWS = "[role=treeitem], [role=option]";
// A parada de Tab da lista: a linha com tabindex 0.
export const STOP = '[role="treeitem"][tabindex="0"], [role="option"][tabindex="0"]';
// O miolo clicável da linha: Enter faz o que o clique faz. Sem miolo, a própria linha é o alvo.
const MAIN = ":scope > .ses-main, :scope > .proj-main, :scope > .tree-name";

// Última linha com o foco (data-fk): é a parada de Tab (tabindex 0) depois de cada repintura.
let cursorFk = "";

// --- regras puras (menu-nav.test.ts) ---

// Chaves de foco (data-fk) a tentar, em ordem, para devolver o foco a um controle que saiu do documento: a dele
// e, se ele é o ⋯ ou o + de uma linha, a da linha. Sem chave (botão de fora do menu) a lista fica vazia.
export function focusKeys(own: string | undefined, rowKey: string | undefined): string[] {
  const keys = [own, rowKey].filter((k): k is string => k !== undefined && k !== "");
  return keys.filter((k, i) => keys.indexOf(k) === i);
}

// O que fazer ao devolver o foco: a primeira chave que ainda existe; senão, se era um controle do menu, a
// parada de Tab da lista ("stop": a linha em que o cursor está); null: não era do menu, nada a fazer.
export function returnTarget(keys: string[], present: (fk: string) => boolean): { fk: string } | "stop" | null {
  for (const fk of keys) if (present(fk)) return { fk };
  return keys.length > 0 ? "stop" : null;
}

// --- documento ---

export const navRows = (list: ParentNode): HTMLElement[] =>
  [...list.querySelectorAll<HTMLElement>(ROWS)].filter((r) => !r.hidden && r.closest("[hidden]") === null);

// A linha (treeitem ou option) que contém o alvo, se for da lista.
export function rowOf(target: EventTarget | null, list: HTMLElement): HTMLElement | null {
  const r = target instanceof Element ? target.closest<HTMLElement>(ROWS) : null;
  return r && list.contains(r) ? r : null;
}

// O controle com a chave de foco fk, em qualquer lugar de root.
export function findByFk(root: ParentNode, fk: string): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>("[data-fk]")].find((x) => x.dataset.fk === fk) ?? null;
}

// id da lista do menu (layout.ts monta o #ws-list com ele). Quem pede a parada de Tab sem dizer onde procura nela.
export const LIST_ID = "ws-list";

// A linha da parada de Tab da lista (tabindex 0), ou null sem linhas. Sem root, procura só na lista do menu: um
// treeitem ou option com tabindex 0 em outro lugar da página (um diálogo) não é a parada do menu.
export function menuStop(root: ParentNode | null = globalThis.document?.getElementById(LIST_ID) ?? null): HTMLElement | null {
  return root?.querySelector<HTMLElement>(STOP) ?? null;
}

// As chaves de foco de um controle do menu (o próprio e a linha dele), para returnTarget.
export function focusKeysOf(el: HTMLElement): string[] {
  return focusKeys(el.dataset.fk, el.closest<HTMLElement>(ROWS)?.dataset.fk);
}

// O que a regra pura precisa saber de cada linha: nível, se abre e se está aberta (vêm dos atributos).
const describeRow = (el: HTMLElement): TreeRow => ({
  level: Number(el.getAttribute("aria-level")) || 1,
  expandable: el.hasAttribute("aria-expanded"),
  expanded: el.getAttribute("aria-expanded") === "true",
});

// Uma parada de Tab só: tabindex 0 na linha do cursor e -1 nas outras. Só escreve o que mudou: atribuir o mesmo
// valor ainda conta como mutação, e isto roda a cada repintura.
export function setStop(list: HTMLElement, stop?: HTMLElement): void {
  const rows = navRows(list);
  const pick =
    stop ??
    rows.find((r) => r.dataset.fk === cursorFk) ??
    rows.find((r) => r.getAttribute("aria-current") === "true") ??
    rows[0];
  for (const r of rows) {
    const want = r === pick ? 0 : -1;
    if (r.tabIndex !== want) r.tabIndex = want;
  }
}

export interface FocusState {
  fk: string | null; // data-fk do controle com foco (linha, ⋯ ou +)
  index: number; // posição da linha dele entre as linhas
}

export function focusState(list: HTMLElement): FocusState | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !list.contains(el)) return null;
  const row = rowOf(el, list);
  return { fk: el.dataset.fk ?? null, index: row ? navRows(list).indexOf(row) : -1 };
}

// Depois de repintar: quem usa o teclado continua no mesmo controle, ou na linha que ocupa o lugar dele quando
// ele sumiu (tarefa encerrada, projeto fechado). Com o nó mantido (a repintura por linha) o foco nem saiu.
export function restoreFocus(list: HTMLElement, st: FocusState | null): void {
  if (st === null || st.fk === null) return;
  const same = findByFk(list, st.fk);
  const rows = navRows(list);
  const target = same ?? rows[Math.min(st.index, rows.length - 1)];
  if (target && target !== document.activeElement) target.focus({ preventScroll: true });
}

// Pé do menu (Arquivadas, Reabrir, Excluir, Encerrar): o controle com o foco, pela chave data-fk.
export function footState(foot: HTMLElement): string | null {
  const el = document.activeElement;
  return el instanceof HTMLElement && foot.contains(el) ? (el.dataset.fk ?? "") : null;
}

// O controle some quando a ação o tira do pé (Reabrir e Excluir tiram a linha): o foco vai para
// "Arquivadas", que sempre existe, em vez de cair no body.
export function restoreFootFocus(foot: HTMLElement, fk: string | null): void {
  if (fk === null) return;
  const target = findByFk(foot, fk) ?? findByFk(foot, "arch");
  if (target && target !== document.activeElement) target.focus({ preventScroll: true });
}

// Fazer o que o clique faz: o miolo da linha (abre a tarefa, abre e fecha o projeto), ou a própria linha.
function activate(row: HTMLElement): void {
  (row.querySelector<HTMLElement>(MAIN) ?? row).click();
}

// Setas, Home e End andam; → e ← abrem, fecham e sobem; Enter e espaço fazem o que o clique faz; a
// tecla de menu de contexto e Shift+F10 abrem o ⋯ da linha. Delegado: as linhas são refeitas a cada repintura.
export function wireMenuKeys(list: HTMLElement): void {
  list.addEventListener("focusin", (e) => {
    const row = rowOf(e.target, list);
    if (!row) return;
    cursorFk = row.dataset.fk ?? cursorFk;
    setStop(list, row);
  });

  // No Windows o navegador abre o menu dele ao SOLTAR a tecla de menu (Shift+F10 incluído), e o foco
  // já terá ido para o diálogo: o keyup se cancela no documento.
  let menuKeyDown = false;
  document.addEventListener(
    "keyup",
    (e) => {
      if (!menuKeyDown || (e.key !== "ContextMenu" && e.key !== "F10")) return;
      menuKeyDown = false;
      e.preventDefault();
    },
    true,
  );

  list.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    const row = rowOf(e.target, list);
    if (!row) return;

    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      const more = row.querySelector<HTMLButtonElement>(":scope > .row-more");
      if (!more) return;
      e.preventDefault();
      menuKeyDown = true;
      more.click();
      return;
    }

    // Enter e espaço só valem na própria linha: num ⋯ ou + com foco (clicado com o mouse) o botão é quem age.
    if (e.key === "Enter" || e.key === " ") {
      if (e.target !== row) return;
      e.preventDefault();
      if (e.repeat) return;
      activate(row);
      return;
    }

    const rows = navRows(list);
    const move = nextIndex(e.key, rows.indexOf(row), rows.map(describeRow));
    if (!move) return;
    e.preventDefault();
    // Abrir ou fechar é o mesmo que clicar no miolo; a repintura devolve o foco à linha pela chave.
    if (move.toggle) {
      activate(row);
      return;
    }
    const to = rows[move.index];
    if (to && to !== row) to.focus();
  });
}
