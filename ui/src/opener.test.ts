import { describe, expect, test } from "vitest";
import { resolveOpener } from "./opener";

// Strings fazem o papel dos elementos: "row" é a linha do menu, "btn-in-d1" um botão dentro do diálogo d1.
const openers = new Map<string, string | null>([["d1", "row"], ["d0", null]]);
const openerOf = (d: string): string | null | undefined => openers.get(d);

describe("resolveOpener: quem abriu o diálogo que vai abrir", () => {
  test("foco fora de qualquer diálogo: é o próprio controle com foco", () => {
    expect(resolveOpener("row", null, openerOf)).toBe("row");
  });

  test("sem foco em controle e sem diálogo aberto: ninguém", () => {
    expect(resolveOpener(null, null, openerOf)).toBeNull();
  });

  test("o menu ⋯ abre Renomear: o botão com foco está dentro de d1, então quem abriu é a linha que abriu d1", () => {
    expect(resolveOpener("btn-in-d1", "d1", openerOf)).toBe("row");
  });

  test("o botão de d1 saiu do foco (desabilitado): sem foco em controle, vale o diálogo aberto", () => {
    expect(resolveOpener(null, "d1", openerOf)).toBe("row");
  });

  test("d1 foi aberto sem controle com foco (opener null): o segundo também não tem, em vez do botão de d1", () => {
    expect(resolveOpener("btn-in-d0", "d0", openerOf)).toBeNull();
  });

  test("diálogo que não passou por openDialog (o do token): vale o controle com foco", () => {
    expect(resolveOpener("input", "token", openerOf)).toBe("input");
  });
});
