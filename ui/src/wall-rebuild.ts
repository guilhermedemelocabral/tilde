// Quando a grade do mural precisa ser refeita. Sem DOM: testado no vitest (ambiente node).
// Só layout, posição das sessões e tipo de quadro mudam a estrutura. Título, estado e mensagem
// são atualizados no lugar, para o xterm não sair do documento e o foco ficar onde está.
import type { WallRect } from "./api";

export interface StructTile {
  kind: string;
  tab: { wsId: string; sid: string } | null;
}

// cols/rows 0 quando não há layout. tiles: retângulos dos quadros, na ordem de leitura.
export function structureKey(cols: number, rows: number, tiles: WallRect[], descs: StructTile[]): string {
  return JSON.stringify({
    g: [cols, rows],
    t: tiles.map((t) => [t.r, t.c, t.h, t.w]),
    k: descs.map((d) => [d.kind, d.tab ? `${d.tab.wsId}/${d.tab.sid}` : ""]),
  });
}

// Quais terminais de quadro existem: um por sessão ao vivo com o Mural na tela; escondido (outra aba), nenhum.
// Cada TileTerm é um xterm com buffer e, ao vivo, um socket: com o Mural fora da tela eles só ocupam memória, e
// a volta faz term.reset() de qualquer jeito (wall-tile.makeSocket), então liberar não custa nada.
export function termKeysWanted(active: boolean, liveKeys: Iterable<string>): Set<string> {
  return active ? new Set(liveKeys) : new Set();
}
