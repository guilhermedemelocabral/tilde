// Funções puras do navegador de pastas: caminhos, ocultas, cravadas e notas da listagem.
import type { DirListing, Workspace } from "./api";
import { matches } from "./menu-model";

// Uma subpasta da listagem: o nome e o caminho absoluto dela.
export interface DirEntry {
  name: string;
  path: string;
}

// Caminho de uma subpasta: "/" + "etc" -> "/etc"; "/home/u" + "a b" -> "/home/u/a b".
export function childPath(parent: string, name: string): string {
  return parent.endsWith("/") ? `${parent}${name}` : `${parent}/${name}`;
}

// Subpastas que aparecem: sem as ocultas (nome com ponto) quando showHidden é falso; ordem mantida.
export function visibleDirs(dirs: string[], showHidden: boolean): string[] {
  return showHidden ? dirs : dirs.filter((d) => !d.startsWith("."));
}

// Filtro de texto da lista de pastas: o mesmo `matches` do menu (sem maiúscula, sem acento). Ordem mantida.
export function filterDirs(dirs: string[], q: string): string[] {
  return dirs.filter((d) => matches(q, d));
}

// Caminho sem a(s) barra(s) do fim, menos a raiz: "/x/a/" e "/x/a" são a mesma pasta.
function trimSlash(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, "") || "/" : p;
}

// Marca as entradas cujo caminho absoluto já é projeto. known: as pastas dos projetos da máquina que
// está na tela (o caminho inteiro conta, não o nome). Não altera a lista recebida.
export function markKnown(entries: DirEntry[], known: string[]): (DirEntry & { known: boolean })[] {
  const set = new Set(known.map(trimSlash));
  return entries.map((e) => ({ ...e, known: set.has(trimSlash(e.path)) }));
}

export function hiddenCount(dirs: string[]): number {
  return dirs.filter((d) => d.startsWith(".")).length;
}

// Workspace já cravado com o mesmo alias e a mesma pasta: "Abrir esta pasta" não cria outro.
export function findPinned(workspaces: Workspace[], alias: string, dir: string): Workspace | undefined {
  return workspaces.find((w) => w.alias === alias && w.dir === dir);
}

// Reaproveita a cravada; senão cria e a guarda em known, para uma nova tentativa no mesmo diálogo não duplicar.
export async function pinWorkspace(
  known: Workspace[],
  alias: string,
  dir: string,
  create: (input: { alias: string; dir: string }) => Promise<Workspace>,
): Promise<Workspace> {
  const found = findPinned(known, alias, dir);
  if (found) return found;
  const ws = await create({ alias, dir });
  known.push(ws);
  return ws;
}

// "Abrir esta pasta" só vale com a listagem pronta e o caminho do campo igual a ela (sem Ir pendente).
export function canOpen(current: DirListing | null, typedPath: string, loading: boolean): boolean {
  return current !== null && !loading && typedPath.trim() === current.path;
}

// Texto de apoio sob a listagem. Ordem: vazia, só ocultas (sem mostrá-las), filtro sem resposta,
// truncada, normal. q é o filtro de texto da lista (vale só para as pastas à vista).
export function listingNote(l: DirListing, showHidden: boolean, q = ""): string {
  if (l.dirs.length === 0) return "Nenhuma subpasta.";
  const shown = visibleDirs(l.dirs, showHidden);
  if (shown.length === 0) return "Só pastas ocultas aqui. Toque em Mostrar ocultas.";
  if (filterDirs(shown, q).length === 0) return `Nenhuma pasta com “${q.trim()}”.`;
  if (l.truncated) return `Mostrando as primeiras ${l.dirs.length} pastas.`;
  return "";
}
