import { describe, expect, test } from "vitest";
import { REDRAW_WINDOW_MS, createCopyRefresh } from "./copy-refresh";

function clock(): { now: () => number; pass: (ms: number) => void } {
  let t = 1000;
  return { now: () => t, pass: (ms) => void (t += ms) };
}

describe("painel Copiar acompanha a tela que mudou de tamanho", () => {
  test("o teclado some quando o painel abre: os redesenhos seguintes atualizam o painel", () => {
    const c = clock();
    const r = createCopyRefresh(c.now);
    r.opened();
    c.pass(186); // medido no APK: a tela do terminal muda de tamanho de 137 a 186 ms depois de o painel abrir
    r.resized();
    c.pass(326); // e o programa termina de redesenhar até 326 ms depois disso
    expect(r.rendered()).toBe(true);
  });

  test("sem mudança de tamanho o painel fica como abriu (o indicador de espera do programa não mexe nele)", () => {
    const c = clock();
    const r = createCopyRefresh(c.now);
    r.opened();
    c.pass(80);
    expect(r.rendered()).toBe(false);
    c.pass(5000);
    expect(r.rendered()).toBe(false);
  });

  test("passado o prazo do redesenho, o painel para de mudar", () => {
    const c = clock();
    const r = createCopyRefresh(c.now);
    r.opened();
    r.resized();
    c.pass(REDRAW_WINDOW_MS);
    expect(r.rendered()).toBe(true);
    c.pass(1);
    expect(r.rendered()).toBe(false);
  });

  test("outra mudança de tamanho com o painel aberto (girar o aparelho) abre o prazo de novo", () => {
    const c = clock();
    const r = createCopyRefresh(c.now);
    r.opened();
    r.resized();
    c.pass(REDRAW_WINDOW_MS + 500);
    expect(r.rendered()).toBe(false);
    r.resized();
    c.pass(200);
    expect(r.rendered()).toBe(true);
  });

  test("painel fechado: mudança de tamanho e redesenho não contam", () => {
    const c = clock();
    const r = createCopyRefresh(c.now);
    r.resized();
    expect(r.rendered()).toBe(false);
    r.opened();
    r.resized();
    r.closed();
    expect(r.rendered()).toBe(false);
    r.opened(); // aberto de novo: a mudança de tamanho do painel anterior não vale
    expect(r.rendered()).toBe(false);
  });
});
