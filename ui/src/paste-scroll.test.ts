import { describe, expect, test } from "vitest";
import { leaveScrollBeforePaste } from "./paste-scroll";

// Medido em 05/12/2026 (tmux 3.4 e 3.5a, servidor isolado): com o histórico rolado, a colagem marcada
// (ESC[200~ texto ESC[201~) não chegava ao programa, 0 de 434 bytes, e a rolagem continuava. Com ESC[I antes
// dela, chegam os mesmos 434 bytes de quando o histórico não está rolado.
describe("colar com o histórico rolado", () => {
  const PASTE = "\x1b[200~echo colado\x1b[201~";

  test("a colagem marcada leva antes o aviso que tira o tmux da rolagem", () => {
    expect(leaveScrollBeforePaste(PASTE)).toBe(`\x1b[I${PASTE}`);
    expect(leaveScrollBeforePaste("\x1b[200~\x1b[201~")).toBe("\x1b[I\x1b[200~\x1b[201~");
  });

  test("tecla, seta, mouse e texto comum seguem como estão", () => {
    for (const data of ["a", "\r", "\x1b[A", "\x1b[<64;10;5M", "\x12", "texto com \x1b[200~ no meio", ""]) {
      expect(leaveScrollBeforePaste(data)).toBe(data);
    }
  });
});
