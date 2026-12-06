import { describe, expect, test } from "vitest";
import { clampKeys, editorKey, type EditorKeys } from "./wall-editor-keys";

const at = (r: number, c: number, anchor: { r: number; c: number } | null = null): EditorKeys => ({ at: { r, c }, anchor });

describe("editorKey: setas sem seleção andam o cursor", () => {
  test("uma célula por seta, dentro da grade", () => {
    expect(editorKey("ArrowRight", at(1, 1), 4, 3).st.at).toEqual({ r: 1, c: 2 });
    expect(editorKey("ArrowLeft", at(1, 1), 4, 3).st.at).toEqual({ r: 1, c: 0 });
    expect(editorKey("ArrowDown", at(1, 1), 4, 3).st.at).toEqual({ r: 2, c: 1 });
    expect(editorKey("ArrowUp", at(1, 1), 4, 3).st.at).toEqual({ r: 0, c: 1 });
  });

  test("na borda o cursor para, e a seta ainda é nossa (a página não rola)", () => {
    for (const [key, from] of [
      ["ArrowLeft", at(0, 0)],
      ["ArrowUp", at(0, 0)],
      ["ArrowRight", at(2, 3)],
      ["ArrowDown", at(2, 3)],
    ] as const) {
      const r = editorKey(key, from, 4, 3);
      expect(r.st.at).toEqual(from.at);
      expect(r.handled).toBe(true);
      expect(r.act).toBe("none");
    }
  });

  test("não começa seleção sozinho", () => {
    expect(editorKey("ArrowRight", at(0, 0), 4, 3).st.anchor).toBeNull();
  });
});

describe("editorKey: Enter seleciona, setas estendem, Enter junta", () => {
  test("Enter sem seleção: marca a célula como ponto de partida", () => {
    const r = editorKey("Enter", at(1, 2), 4, 3);
    expect(r).toEqual({ st: at(1, 2, { r: 1, c: 2 }), act: "start", handled: true });
  });

  test("com a seleção marcada, as setas movem só a ponta e a âncora fica", () => {
    let st = editorKey("Enter", at(0, 0), 4, 3).st;
    st = editorKey("ArrowRight", st, 4, 3).st;
    st = editorKey("ArrowDown", st, 4, 3).st;
    expect(st).toEqual(at(1, 1, { r: 0, c: 0 }));
  });

  test("Enter com a ponta longe da âncora: junta, e a seleção termina", () => {
    const r = editorKey("Enter", at(1, 1, { r: 0, c: 0 }), 4, 3);
    expect(r.act).toBe("merge");
    expect(r.st.anchor).toBeNull();
    expect(r.st.at).toEqual({ r: 1, c: 1 });
    expect(r.handled).toBe(true);
  });

  test("Enter na própria âncora (um clique): escolhe a junção que estiver ali", () => {
    const r = editorKey("Enter", at(1, 1, { r: 1, c: 1 }), 4, 3);
    expect(r.act).toBe("pick");
    expect(r.st.anchor).toBeNull();
  });

  test("a barra de espaço faz o mesmo que Enter", () => {
    expect(editorKey(" ", at(0, 0), 4, 3).act).toBe("start");
    expect(editorKey(" ", at(1, 1, { r: 0, c: 0 }), 4, 3).act).toBe("merge");
  });

  test("Esc com seleção: cancela e o editor não fecha", () => {
    const r = editorKey("Escape", at(1, 1, { r: 0, c: 0 }), 4, 3);
    expect(r.act).toBe("cancel");
    expect(r.st.anchor).toBeNull();
    expect(r.handled).toBe(true);
  });

  test("Esc sem seleção não é nosso: o editor fecha", () => {
    const r = editorKey("Escape", at(1, 1), 4, 3);
    expect(r.handled).toBe(false);
    expect(r.act).toBe("none");
  });

  test("outras teclas não são nossas (Tab segue para o botão seguinte)", () => {
    for (const k of ["Tab", "a", "Shift", "Home", "PageDown"]) {
      const r = editorKey(k, at(1, 1), 4, 3);
      expect(r.handled).toBe(false);
      expect(r.st).toEqual(at(1, 1));
    }
  });
});

describe("clampKeys", () => {
  test("trocar a grade para menor traz o cursor e a âncora para dentro", () => {
    expect(clampKeys(at(5, 6, { r: 7, c: 7 }), 3, 2)).toEqual(at(1, 2, { r: 1, c: 2 }));
  });

  test("dentro da grade, igual", () => {
    expect(clampKeys(at(1, 1), 4, 3)).toEqual(at(1, 1));
  });

  test("não muda a entrada", () => {
    const st = at(5, 6);
    clampKeys(st, 3, 2);
    expect(st).toEqual(at(5, 6));
  });
});
