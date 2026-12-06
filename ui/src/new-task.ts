// Regras puras de "Nova tarefa": a lista de projetos para escolher, o filtro e o item ativo do teclado.
// Sem DOM (testes no node); o diálogo fica em new-task-dialog.ts.
import type { Machine, WorkspaceView } from "./api";
import { HOME_LABEL, matches } from "./menu-model";
import { hiddenFolder } from "./tree";

// Como um projeto aparece na lista: o nome e, em cinza ao lado, a máquina. A pasta de início (~) vira
// "início".
export function projectChoiceLabel(v: WorkspaceView): { label: string; sub: string } {
  return { label: hiddenFolder(v) ? HOME_LABEL : v.workspace.label, sub: v.workspace.alias };
}

export interface ProjectChoice {
  view: WorkspaceView;
  label: string;
  sub: string; // máquina
}

// Todos os projetos para escolher, na ordem do menu: máquinas na ordem de `machines` (as que só existem
// pelas pastas vêm depois, na ordem em que aparecem), pastas de cada uma por workspace.order e o início
// (~) por último. A ~ vazia entra: é por ela que se abre um terminal sem projeto.
// Filtro q: casa o nome mostrado ou a máquina, sem maiúscula nem acento. Vazio casa tudo.
export function projectChoices(machines: Machine[], views: WorkspaceView[], q: string): ProjectChoice[] {
  const aliases = machines.map((m) => m.alias);
  for (const v of views) if (!aliases.includes(v.workspace.alias)) aliases.push(v.workspace.alias);
  const out: ProjectChoice[] = [];
  for (const alias of aliases) {
    const mine = views.filter((v) => v.workspace.alias === alias);
    const byOrder = (a: WorkspaceView, b: WorkspaceView) => a.workspace.order - b.workspace.order;
    const ordered = [...mine.filter((v) => !hiddenFolder(v)).sort(byOrder), ...mine.filter(hiddenFolder).sort(byOrder)];
    for (const v of ordered) {
      const c = projectChoiceLabel(v);
      if (matches(q, c.label, c.sub)) out.push({ view: v, ...c });
    }
  }
  return out;
}

// Item ativo ao abrir ou ao mudar o filtro: o primeiro projeto (Enter escolhe ele). Sem projeto, nenhum:
// Enter não abre "Outra pasta…" sem querer.
export function initialActive(projectCount: number): number {
  return projectCount > 0 ? 0 : -1;
}

// Move o item ativo pelas setas (total inclui o "Outra pasta…" do fim). Para nas pontas, não dá a volta.
// -1 é "nenhum ativo". Home e End não entram: no campo de texto eles movem o cursor. Outra tecla não mexe.
export function stepActive(active: number, total: number, key: string): number {
  if (total <= 0) return -1;
  switch (key) {
    case "ArrowDown":
      return Math.min(total - 1, active + 1);
    case "ArrowUp":
      return active < 0 ? -1 : Math.max(0, active - 1);
    default:
      return active;
  }
}
