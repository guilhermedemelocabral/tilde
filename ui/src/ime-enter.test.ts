import { describe, expect, test } from "vitest";
import { IME_DEL_WINDOW_MS, IME_ENTER_GAP_MS, IME_KEYCODE, createImeEnter } from "./ime-enter";

// Sequências medidas em 05/12 no aplicativo (emulador pier_api34, Gboard, WebView 113), tecla por tecla do
// teclado virtual: evidencia/f2/70-p4-apk.txt e dbg_p4d.
describe("Enter do teclado virtual", () => {
  function setup(): { ime: ReturnType<typeof createImeEnter>; tick: (ms: number) => void; cleared: () => number } {
    let now = 1000;
    let cleared = 0;
    return { ime: createImeEnter(() => now, () => void cleared++), tick: (ms) => void (now += ms), cleared: () => cleared };
  }

  test("depois do Enter em composição o campo de digitação é esvaziado (como o xterm faz no Enter comum)", () => {
    const { ime, cleared } = setup();
    ime.compositionEnd("test ");
    expect(ime.data("test ")).toBe("test ");
    expect(cleared()).toBe(0);
    ime.compositionEnd("ok\n");
    expect(ime.data("ok\n")).toBe("ok\r");
    expect(cleared()).toBe(1);
  });

  test("Enter com a palavra ainda em composição: o teclado entrega 'ok' e a quebra de linha juntos, e vai Enter", () => {
    const { ime, tick } = setup();
    ime.compositionEnd("ok\n");
    tick(1);
    expect(ime.data("ok\n")).toBe("ok\r");
  });

  test("só a quebra de linha em composição também vira Enter", () => {
    const { ime } = setup();
    ime.compositionEnd("\n");
    expect(ime.data("\n")).toBe("\r");
  });

  test("palavra comum em composição passa igual", () => {
    const { ime } = setup();
    ime.compositionEnd("test ");
    expect(ime.data("test ")).toBe("test ");
  });

  test("Ctrl+J (quebra de linha digitada, sem composição) continua sendo \\n", () => {
    const { ime } = setup();
    expect(ime.data("\n")).toBe("\n");
    ime.compositionEnd("ok ");
    expect(ime.data("ok ")).toBe("ok ");
    expect(ime.data("\n")).toBe("\n");
  });

  test("a composição vale para o dado seguinte e só para ele", () => {
    const { ime } = setup();
    ime.compositionEnd("ok\n");
    expect(ime.data("ok\n")).toBe("ok\r");
    expect(ime.data("ok\n")).toBe("ok\n");
  });

  test("Enter depois de um espaço ou ponto: vai o Enter e o apagar que vinha atrás dele é descartado", () => {
    const { ime, tick } = setup();
    ime.keyDown(IME_KEYCODE, "ok ");
    tick(1);
    ime.keyDown(13, "ok ");
    expect(ime.data("\r")).toBe("\r");
    tick(2);
    expect(ime.data("\x7f")).toBeNull();
    // só um: o apagar seguinte é da pessoa
    expect(ime.data("\x7f")).toBe("\x7f");
  });

  test("Enter com o campo vazio não arma o descarte (não vem apagar atrás)", () => {
    const { ime, tick } = setup();
    ime.keyDown(IME_KEYCODE, "");
    ime.keyDown(13, "");
    expect(ime.data("\r")).toBe("\r");
    tick(5);
    expect(ime.data("\x7f")).toBe("\x7f");
  });

  test("Enter de teclado físico (sem a tecla 229 antes) não arma o descarte", () => {
    const { ime, tick } = setup();
    ime.keyDown(13, "ok ");
    expect(ime.data("\r")).toBe("\r");
    tick(5);
    expect(ime.data("\x7f")).toBe("\x7f");
  });

  test("tecla 229 antiga (fora do intervalo medido) não arma o descarte", () => {
    const { ime, tick } = setup();
    ime.keyDown(IME_KEYCODE, "ok ");
    tick(IME_ENTER_GAP_MS + 1);
    ime.keyDown(13, "ok ");
    expect(ime.data("\r")).toBe("\r");
    expect(ime.data("\x7f")).toBe("\x7f");
  });

  test("o apagar que chega depois da janela é da pessoa", () => {
    const { ime, tick } = setup();
    ime.keyDown(IME_KEYCODE, "ok.");
    ime.keyDown(13, "ok.");
    expect(ime.data("\r")).toBe("\r");
    tick(IME_DEL_WINDOW_MS + 1);
    expect(ime.data("\x7f")).toBe("\x7f");
  });

  test("o apagar do teclado virtual no meio da palavra (229 sem Enter) passa", () => {
    const { ime, tick } = setup();
    ime.keyDown(IME_KEYCODE, "tes");
    tick(1);
    expect(ime.data("\x7f")).toBe("\x7f");
  });

  test("outro dado dentro da janela não é descartado e desarma", () => {
    const { ime } = setup();
    ime.keyDown(IME_KEYCODE, "ok ");
    ime.keyDown(13, "ok ");
    expect(ime.data("\r")).toBe("\r");
    expect(ime.data("a")).toBe("a");
    expect(ime.data("\x7f")).toBe("\x7f");
  });
});
