// Rolagem por toque: funções puras. A tela manda estas sequências ao tmux quando o app
// pede mouse (mouseTrackingMode); sem isso o próprio xterm rola o buffer.

// Roda do mouse em SGR (modo 1006): up = 64, down = 65. Coordenadas 1-based.
export function wheelSeq(dir: "up" | "down", col: number, row: number): string {
  return `\x1b[<${dir === "up" ? 64 : 65};${col};${row}M`;
}

// Quantas linhas rolar para um arrasto vertical de dy px. Sinal = direção (dedo para baixo, dy > 0, sobe o histórico).
export function stepsFromDrag(dy: number, cellHeight: number): number {
  if (!(cellHeight > 0)) return 0;
  const n = Math.trunc(dy / cellHeight);
  return n === 0 ? 0 : n; // evita -0
}

// Célula (1-based) sob um ponto da tela, dado o retângulo do terminal e o tamanho em células.
export function cellAt(
  x: number,
  y: number,
  box: { left: number; top: number; width: number; height: number },
  cols: number,
  rows: number,
): { col: number; row: number } {
  const cw = box.width / cols;
  const ch = box.height / rows;
  const col = cw > 0 ? Math.floor((x - box.left) / cw) + 1 : 1;
  const row = ch > 0 ? Math.floor((y - box.top) / ch) + 1 : 1;
  return { col: Math.min(Math.max(col, 1), cols), row: Math.min(Math.max(row, 1), rows) };
}
