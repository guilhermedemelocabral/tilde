// Colar com o histórico rolado. O tmux descarta a colagem marcada (ESC[200~ texto ESC[201~) enquanto o painel
// está na rolagem do histórico, e o marcador de início não é uma tecla que a tabela copy-mode deixe trocar
// ("unknown key: PasteStart"). Medido em 05/12/2026, tmux 3.4 e 3.5a: de 434 bytes colados o programa lia 0, e a
// rolagem continuava.
//
// ESC[I é o aviso "o terminal ganhou o foco". O tmux o lê do terminal como uma tecla sem atalho próprio: na
// rolagem ela cai no atalho Any da tabela copy-mode (motor/internal/tmux/tmux.go), que sai da rolagem; fora
// dela o tmux não a repassa. Medido nas duas versões, com focus-events off (o padrão do tmux, e o do servidor
// das tarefas), em programa simples, programa que pediu colagem marcada e programa que pediu aviso de foco: com
// ESC[I antes, a colagem com o histórico rolado chega igual à de fora da rolagem, e fora da rolagem o programa lê
// os mesmos bytes de antes.
//
// Limites, os dois sem medida:
//   - focus-events on não foi medido. O roteiro ligou a opção com o cliente já anexado, e o tmux só pede o aviso
//     de foco ao terminal quando o cliente anexa (manual do tmux, opção focus-events; tty.c:504 no 3.4).
//   - Vale até o tmux 3.7c. No 3.8 o aviso de foco deixa de ser tratado como tecla ("Focus events are not keys
//     and cannot be bound", server-client.c:1523 na etiqueta 3.8, commit 013ada58c864 de 28/08/2026): ESC[I não
//     chega ao atalho Any, e a colagem com o histórico rolado volta a não chegar. Lido na fonte, não executado.
const PASTE_START = "\x1b[200~";
const FOCUS_IN = "\x1b[I";

// O que vai para o terminal: a colagem marcada leva ESC[I na frente; o resto segue como está.
export function leaveScrollBeforePaste(data: string): string {
  return data.startsWith(PASTE_START) ? FOCUS_IN + data : data;
}
