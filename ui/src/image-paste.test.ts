import { describe, expect, test } from "vitest";
import { encodeType, fitWithin, IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, pastedImages, typedPaths, type ClipLike } from "./image-paste";

const file = (type: string, name = "x") => ({ type, name });

function clip(text: string, files: { type: string; name: string }[], items?: { kind: string; type: string; file: { type: string; name: string } | null }[]): ClipLike<{ type: string; name: string }> {
  return {
    getData: (t: string) => (t === "text/plain" ? text : ""),
    files,
    items: (items ?? []).map((i) => ({ kind: i.kind, type: i.type, getAsFile: () => i.file })),
  };
}

describe("pastedImages", () => {
  test("print da tela (só imagem, sem texto) vira imagem para enviar", () => {
    const png = file("image/png", "image.png");
    expect(pastedImages(clip("", [png]))).toEqual([png]);
  });

  test("com texto junto, o texto ganha: o xterm cola o texto como sempre", () => {
    expect(pastedImages(clip("=SOMA(A1:A3)", [file("image/png")]))).toEqual([]);
  });

  test("arquivos que não são imagem ficam de fora", () => {
    const jpg = file("image/jpeg", "foto.jpg");
    expect(pastedImages(clip("", [file("application/pdf", "a.pdf"), jpg]))).toEqual([jpg]);
  });

  test("sem files, lê os itens do tipo arquivo", () => {
    const png = file("image/png");
    const got = pastedImages(clip("", [], [
      { kind: "string", type: "text/html", file: null },
      { kind: "file", type: "image/png", file: png },
    ]));
    expect(got).toEqual([png]);
  });

  test("nada para colar devolve vazio", () => {
    expect(pastedImages(clip("", []))).toEqual([]);
    expect(pastedImages(null)).toEqual([]);
  });
});

describe("fitWithin", () => {
  test("cabe: null (manda o arquivo como está)", () => {
    expect(fitWithin(1920, 1080, IMAGE_MAX_EDGE)).toBeNull();
    expect(fitWithin(2000, 2000, IMAGE_MAX_EDGE)).toBeNull();
  });

  test("foto de 4000×3000 vira 2000×1500", () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ w: 2000, h: 1500 });
  });

  test("retrato alto: o lado maior é a altura", () => {
    expect(fitWithin(3000, 4000, 2000)).toEqual({ w: 1500, h: 2000 });
  });

  test("lado pequeno nunca vira zero", () => {
    expect(fitWithin(10000, 3, 2000)).toEqual({ w: 2000, h: 1 });
  });
});

describe("encodeType", () => {
  test("JPEG continua JPEG (foto); o resto vira PNG (print com texto fica nítido)", () => {
    expect(encodeType("image/jpeg")).toBe("image/jpeg");
    expect(encodeType("image/png")).toBe("image/png");
    expect(encodeType("image/webp")).toBe("image/png");
    expect(encodeType("")).toBe("image/png");
  });
});

describe("typedPaths", () => {
  test("caminho simples vai como está, com um espaço depois e sem Enter", () => {
    expect(typedPaths(["/root/.cache/tilde/imagens/20261109-140322-3fa9c1d2.png"])).toBe(
      "/root/.cache/tilde/imagens/20261109-140322-3fa9c1d2.png ",
    );
  });

  test("várias imagens: separadas por espaço", () => {
    expect(typedPaths(["/a/1.png", "/a/2.jpg"])).toBe("/a/1.png /a/2.jpg ");
  });

  test("casa com espaço ou aspas vai entre aspas simples", () => {
    expect(typedPaths(["/home/meu user/.cache/tilde/imagens/a.png"])).toBe("'/home/meu user/.cache/tilde/imagens/a.png' ");
    expect(typedPaths(["/home/d'arc/a.png"])).toBe("'/home/d'\\''arc/a.png' ");
  });
});

test("teto do arquivo igual ao do motor (10 MB)", () => {
  expect(IMAGE_MAX_BYTES).toBe(10 * 1024 * 1024);
});
