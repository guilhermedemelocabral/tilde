import { describe, expect, test } from "vitest";
import { appShortcut, EMPTY_HINT, EXIT_CHORD, EXIT_DESCRIPTION, ZOOM_HINT, termKeyAction, type KeyLike } from "./term-keys";

const key = (over: Partial<KeyLike> = {}): KeyLike => ({ type: "keydown", key: "M", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, ...over });

describe("termKeyAction: Ctrl+Shift+M tira o foco do terminal", () => {
  test("o acorde apertado (keydown) sai do terminal", () => {
    expect(termKeyAction(key())).toBe("exit");
  });

  test("com Caps Lock a tecla vem minúscula e o acorde vale do mesmo jeito", () => {
    expect(termKeyAction(key({ key: "m" }))).toBe("exit");
  });

  test("keyup e keypress do acorde são engolidos: nada disso chega ao pty", () => {
    expect(termKeyAction(key({ type: "keyup" }))).toBe("swallow");
    expect(termKeyAction(key({ type: "keypress" }))).toBe("swallow");
  });

  test("Ctrl+M sozinho (é o Enter do terminal) e Shift+M (a letra M) passam", () => {
    expect(termKeyAction(key({ shiftKey: false }))).toBe("pass");
    expect(termKeyAction(key({ ctrlKey: false }))).toBe("pass");
  });

  test("com Alt ou Meta junto, o acorde é outro e passa", () => {
    expect(termKeyAction(key({ altKey: true }))).toBe("pass");
    expect(termKeyAction(key({ metaKey: true }))).toBe("pass");
  });

  test("outras teclas com Ctrl+Shift passam (Ctrl+Shift+C copia, por exemplo)", () => {
    expect(termKeyAction(key({ key: "C" }))).toBe("pass");
    expect(termKeyAction(key({ key: "N" }))).toBe("pass");
  });

  test("composição de IME (key = Process) passa", () => {
    expect(termKeyAction(key({ key: "Process" }))).toBe("pass");
  });
});

// Copiar e colar como no Terminal do Windows: Ctrl+V cola (o xterm mandaria ^V e cancelaria a colagem do
// navegador); Ctrl+C copia quando há texto selecionado no xterm (Shift+arrasto) e, sem seleção, segue ^C.
describe("termKeyAction: Ctrl+V cola e Ctrl+C copia a seleção", () => {
  const v = (over: Partial<KeyLike> = {}): KeyLike => key({ key: "v", shiftKey: false, ...over });
  const c = (over: Partial<KeyLike> = {}): KeyLike => key({ key: "c", shiftKey: false, ...over });

  test("Ctrl+V apertado cola, com ou sem seleção e com Caps Lock", () => {
    expect(termKeyAction(v())).toBe("paste");
    expect(termKeyAction(v({ key: "V" }))).toBe("paste");
    expect(termKeyAction(v(), true)).toBe("paste");
  });

  test("keyup e keypress de Ctrl+V são engolidos: o ^V nunca chega ao pty", () => {
    expect(termKeyAction(v({ type: "keyup" }))).toBe("swallow");
    expect(termKeyAction(v({ type: "keypress" }))).toBe("swallow");
  });

  test("Ctrl+Shift+V, Alt e Meta ficam com o navegador e o xterm (passam)", () => {
    expect(termKeyAction(v({ shiftKey: true }))).toBe("pass");
    expect(termKeyAction(v({ altKey: true }))).toBe("pass");
    expect(termKeyAction(v({ metaKey: true }))).toBe("pass");
  });

  test("Ctrl+C com seleção copia; sem seleção é o ^C de sempre", () => {
    expect(termKeyAction(c(), true)).toBe("copy");
    expect(termKeyAction(c({ key: "C" }), true)).toBe("copy");
    expect(termKeyAction(c(), false)).toBe("pass");
    expect(termKeyAction(c())).toBe("pass");
  });

  test("keyup de Ctrl+C com seleção é engolido; Ctrl+Shift+C passa", () => {
    expect(termKeyAction(c({ type: "keyup" }), true)).toBe("swallow");
    expect(termKeyAction(c({ shiftKey: true }), true)).toBe("pass");
  });
});

describe("textos do atalho", () => {
  test("a dica do ampliado fala do Esc e do acorde de saída", () => {
    expect(ZOOM_HINT).toBe("Esc volta ao Mural · Ctrl+Shift+M sai do terminal");
  });

  test("a descrição que o leitor de tela lê no terminal diz o acorde", () => {
    expect(EXIT_DESCRIPTION).toContain("Ctrl+Shift+M");
  });

  // Spec §4.2: o atalho aparece na dica do ampliado e no estado vazio (só com teclado de verdade: o CSS a esconde
  // no toque). O acorde vem de EXIT_CHORD, não de uma cópia do texto.
  test("a dica do estado vazio diz o acorde e o que ele faz", () => {
    expect(EMPTY_HINT).toBe("No terminal, Ctrl+Shift+M devolve o teclado ao menu.");
    expect(EMPTY_HINT).toContain(EXIT_CHORD);
  });
});

describe("appShortcut: atalhos globais dentro e fora do terminal", () => {
  const k = (over: Partial<KeyLike> = {}): KeyLike => ({ type: "keydown", key: "", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...over });

  test("Ctrl+Shift+K e Alt+K abrem o quick-switcher", () => {
    expect(appShortcut(k({ key: "K", ctrlKey: true, shiftKey: true }))).toEqual({ kind: "quick-switch" });
    expect(appShortcut(k({ key: "k", ctrlKey: true, shiftKey: true }))).toEqual({ kind: "quick-switch" });
    expect(appShortcut(k({ key: "k", altKey: true }))).toEqual({ kind: "quick-switch" });
    expect(appShortcut(k({ key: "K", altKey: true }))).toEqual({ kind: "quick-switch" });
  });

  test("Alt+1..Alt+9 trocam abas por índice 0..8", () => {
    expect(appShortcut(k({ key: "1", altKey: true }))).toEqual({ kind: "tab", index: 0 });
    expect(appShortcut(k({ key: "5", altKey: true }))).toEqual({ kind: "tab", index: 4 });
    expect(appShortcut(k({ key: "9", altKey: true }))).toEqual({ kind: "tab", index: 8 });
  });

  test("Alt+0 e Alt+M alternam Mural", () => {
    expect(appShortcut(k({ key: "0", altKey: true }))).toEqual({ kind: "wall" });
    expect(appShortcut(k({ key: "m", altKey: true }))).toEqual({ kind: "wall" });
    expect(appShortcut(k({ key: "M", altKey: true }))).toEqual({ kind: "wall" });
  });

  test("navegação e ações com Alt", () => {
    expect(appShortcut(k({ key: "[", altKey: true }))).toEqual({ kind: "tab-prev" });
    expect(appShortcut(k({ key: "]", altKey: true }))).toEqual({ kind: "tab-next" });
    expect(appShortcut(k({ key: "n", altKey: true }))).toEqual({ kind: "new-task" });
    expect(appShortcut(k({ key: "t", altKey: true }))).toEqual({ kind: "new-here" });
    expect(appShortcut(k({ key: "w", altKey: true }))).toEqual({ kind: "close-tab" });
    expect(appShortcut(k({ key: "/", altKey: true }))).toEqual({ kind: "search" });
    expect(appShortcut(k({ key: "u", altKey: true }))).toEqual({ kind: "next-waiting" });
  });

  test("não interfere em readline/bash nem quando Meta/Ctrl/Shift estão errados", () => {
    for (const ch of ["b", "f", "d"]) {
      expect(appShortcut(k({ key: ch, altKey: true }))).toBeNull();
    }
    for (const ch of ["k", "c", "w", "r"]) {
      expect(appShortcut(k({ key: ch, ctrlKey: true }))).toBeNull();
    }
    expect(appShortcut(k({ key: "k", altKey: true, metaKey: true }))).toBeNull();
    expect(appShortcut(k({ key: "k", altKey: true, ctrlKey: true }))).toBeNull();
    expect(appShortcut(k({ key: "1", altKey: true, shiftKey: true }))).toBeNull();
    expect(appShortcut(k({ key: "n", altKey: true, metaKey: true }))).toBeNull();
  });
});
