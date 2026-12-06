import { describe, expect, test } from "vitest";
import { dialogShape, MENU_MARGIN, menuAnchor, POPOVER_GAP, popoverPosition, usesSheet, type Rect } from "./popover";
import { NARROW_PX } from "./state";

const rect = (left: number, top: number, w = 28, h = 28): Rect => ({ left, top, right: left + w, bottom: top + h });
const VP = { w: 1920, h: 1080 };
const SIZE = { w: 320, h: 220 };

describe("popoverPosition", () => {
  test("cabe: abre logo abaixo do gatilho, alinhado à esquerda dele", () => {
    const a = rect(215, 300);
    const p = popoverPosition(a, SIZE, VP);
    expect(p.left).toBe(a.left);
    expect(p.top).toBe(a.bottom + POPOVER_GAP);
    expect(p.side).toBe("below");
  });

  test("gatilho perto da borda direita: alinha o fim do menu com o fim do gatilho", () => {
    const a = rect(1860, 300);
    const p = popoverPosition(a, SIZE, VP);
    expect(p.left + SIZE.w).toBe(a.right);
    expect(p.left).toBeGreaterThanOrEqual(MENU_MARGIN);
  });

  test("sem espaço embaixo e com espaço em cima: abre acima do gatilho", () => {
    const a = rect(215, 1000);
    const p = popoverPosition(a, SIZE, VP);
    expect(p.side).toBe("above");
    expect(p.top + SIZE.h).toBe(a.top - POPOVER_GAP);
  });

  test("não cabe em cima nem embaixo: fica dentro da tela do mesmo jeito", () => {
    const p = popoverPosition(rect(100, 150), { w: 300, h: 260 }, { w: 800, h: 400 });
    expect(p.top).toBeGreaterThanOrEqual(MENU_MARGIN);
    expect(p.top + 260).toBeLessThanOrEqual(400 - MENU_MARGIN);
  });

  test("mais alto ou mais largo que a tela: encosta na margem (o CSS rola o resto)", () => {
    const p = popoverPosition(rect(300, 300), { w: 900, h: 900 }, { w: 800, h: 600 });
    expect(p.left).toBe(MENU_MARGIN);
    expect(p.top).toBe(MENU_MARGIN);
  });

  test("em qualquer ponto da tela o menu fica inteiro dentro dela", () => {
    const vp = { w: 1024, h: 700 };
    for (let x = 0; x <= vp.w - 28; x += 61) {
      for (let y = 0; y <= vp.h - 28; y += 47) {
        const p = popoverPosition(rect(x, y), SIZE, vp);
        expect(p.left, `x=${x} y=${y}`).toBeGreaterThanOrEqual(MENU_MARGIN);
        expect(p.top, `x=${x} y=${y}`).toBeGreaterThanOrEqual(MENU_MARGIN);
        expect(p.left + SIZE.w, `x=${x} y=${y}`).toBeLessThanOrEqual(vp.w - MENU_MARGIN);
        expect(p.top + SIZE.h, `x=${x} y=${y}`).toBeLessThanOrEqual(vp.h - MENU_MARGIN);
      }
    }
  });
});

// Abaixo de 600 px (o mesmo limite do menu lateral) o menu sobe de baixo como folha; a partir dele, com um
// gatilho para ancorar, vira popover. Sem gatilho (a tela abriu o diálogo sozinha) ele fica no centro.
describe("usesSheet", () => {
  test("a folha vale abaixo de 600 px", () => {
    expect(NARROW_PX).toBe(600); // o mesmo limite do menu lateral (state.NARROW_PX), não uma cópia
    expect(usesSheet(599)).toBe(true);
    expect(usesSheet(360)).toBe(true);
    expect(usesSheet(412)).toBe(true);
    expect(usesSheet(600)).toBe(false);
    expect(usesSheet(1920)).toBe(false);
  });
});

// Três formas: "center" (formulários), "menu" (⋯ e listas de escolha: seguem o gatilho) e "ask" (pergunta que
// não se desfaz: no PC fica no meio, com o fundo escurecido, para ninguém a perder de vista ou confirmar sem
// ler). No celular, menu e pergunta sobem de baixo; o formulário fica onde estava.
describe("dialogShape", () => {
  test("menu com gatilho: popover no PC, folha no celular", () => {
    expect(dialogShape("menu", 1920, true)).toBe("pop");
    expect(dialogShape("menu", 600, true)).toBe("pop");
    expect(dialogShape("menu", 599, true)).toBe("sheet");
    expect(dialogShape("menu", 412, true)).toBe("sheet");
  });

  test("menu sem gatilho (a tela o abriu sozinha): no meio no PC", () => {
    expect(dialogShape("menu", 1920, false)).toBe("center");
    expect(dialogShape("menu", 360, false)).toBe("sheet");
  });

  test("pergunta nunca ancora: no meio no PC, mesmo com gatilho; folha no celular", () => {
    expect(dialogShape("ask", 1920, true)).toBe("center");
    expect(dialogShape("ask", 1920, false)).toBe("center");
    expect(dialogShape("ask", 599, true)).toBe("sheet");
    expect(dialogShape("ask", 360, false)).toBe("sheet");
  });

  test("formulário: sempre no meio", () => {
    for (const w of [360, 599, 600, 1920]) expect(dialogShape("center", w, true)).toBe("center");
  });
});

// Quem é o gatilho de um menu. Aberto de dentro de outro menu (⋯ › Pôr no Mural…), vale o gatilho do primeiro (o
// botão que o abriu saiu da tela com ele). Aberto de dentro de um diálogo que não é menu (Configurações), vale o
// controle apertado: o opener do diálogo de fora (o ⚙) é outro lugar da tela.
describe("menuAnchor", () => {
  test("dentro de outro menu: o gatilho do primeiro", () => {
    expect(menuAnchor(true, "⋯ da linha", "escolha no menu", "escolha no menu")).toBe("⋯ da linha");
  });

  test("dentro de Configurações: o botão apertado, não o ⚙ que abriu Configurações", () => {
    // resolved é o que resolveOpener devolve: o opener de Configurações (o ⚙).
    expect(menuAnchor(false, "⚙", "Remover", "Remover")).toBe("Remover");
  });

  test("sem diálogo aberto: o controle com foco", () => {
    expect(menuAnchor(false, "⋯", "⋯", null)).toBe("⋯");
  });

  test("sem foco (Safari não foca o botão ao clicar): o último botão apertado", () => {
    expect(menuAnchor(false, null, null, "⋯ apertado")).toBe("⋯ apertado");
    expect(menuAnchor(true, null, null, "⋯ apertado")).toBe("⋯ apertado");
  });

  test("ninguém: null", () => {
    expect(menuAnchor(false, null, null, null)).toBeNull();
    expect(menuAnchor(true, null, null, null)).toBeNull();
  });
});
