// Título da aba do navegador: "(N) Tilde" quando N tarefas esperam você, "Tilde" sem nenhuma.
import type { WorkspaceView } from "./api";

export function pageTitle(waiting: number): string {
  return Number.isInteger(waiting) && waiting > 0 ? `(${waiting}) Tilde` : "Tilde";
}

// Tarefas no estado "esperando você", em todos os projetos (as arquivadas não contam).
export function waitingCount(views: WorkspaceView[]): number {
  return views.reduce((n, v) => n + v.sessions.filter((s) => s.state === "waiting").length, 0);
}
