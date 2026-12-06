import { describe, expect, test } from "vitest";
import type { Machine, WorkspaceView } from "./api";
import { initialActive, projectChoiceLabel, projectChoices, stepActive } from "./new-task";

function view(id: string, label: string, alias: string, order: number): WorkspaceView {
  return { workspace: { id, label, alias, dir: `/w/${label}`, order }, sessions: [], archived: [], error: "" };
}

const machines: Machine[] = [
  { alias: "vps", error: "" },
  { alias: "ryzen", error: "" },
  { alias: "mini", error: "" },
];

describe("projectChoiceLabel", () => {
  test("a pasta de início (~) vira início, com a máquina ao lado", () => {
    expect(projectChoiceLabel(view("a", "~", "vps", 0))).toEqual({ label: "início", sub: "vps" });
  });

  test("uma pasta comum mantém o nome e traz a máquina", () => {
    expect(projectChoiceLabel(view("b", "api-loja", "vps", 1))).toEqual({ label: "api-loja", sub: "vps" });
  });

  test("um projeto que se chama início de verdade não vira a ~ (só o rótulo ~ vale)", () => {
    expect(projectChoiceLabel(view("c", "início", "mini", 2))).toEqual({ label: "início", sub: "mini" });
  });
});

describe("projectChoices", () => {
  const views = [
    view("r0", "~", "ryzen", 0),
    view("v1", "api-loja", "vps", 1),
    view("v0", "~", "vps", 0),
    view("r2", "tmp", "ryzen", 2),
    view("r1", "mapadacidade", "ryzen", 1),
    view("m1", "Feira Livre", "mini", 1),
    view("m0", "~", "mini", 0),
  ];
  const names = (q: string, ms = machines, vs = views) => projectChoices(ms, vs, q).map((c) => `${c.label}|${c.sub}`);

  test("máquinas na ordem delas, pastas por order e o início por último em cada máquina", () => {
    expect(names("")).toEqual([
      "api-loja|vps",
      "início|vps",
      "mapadacidade|ryzen",
      "tmp|ryzen",
      "início|ryzen",
      "Feira Livre|mini",
      "início|mini",
    ]);
  });

  test("cada escolha guarda a vista de onde veio", () => {
    expect(projectChoices(machines, views, "").map((c) => c.view.workspace.id)).toEqual(["v1", "v0", "r1", "r2", "r0", "m1", "m0"]);
  });

  test("filtra pelo nome do projeto, sem maiúscula nem acento", () => {
    expect(names("CIDA")).toEqual(["mapadacidade|ryzen"]);
    expect(names("féira")).toEqual(["Feira Livre|mini"]);
  });

  test("filtra pela máquina: todos os projetos dela", () => {
    expect(names("mini")).toEqual(["Feira Livre|mini", "início|mini"]);
  });

  test("a palavra início acha as três ~", () => {
    expect(names("inicio")).toEqual(["início|vps", "início|ryzen", "início|mini"]);
  });

  test("filtro sem resposta devolve lista vazia", () => {
    expect(names("zzzz")).toEqual([]);
  });

  test("espaços nas pontas do filtro não contam", () => {
    expect(names("  cida  ")).toEqual(["mapadacidade|ryzen"]);
  });

  test("pasta de uma máquina fora de machines entra depois das outras, na ordem em que aparece", () => {
    const extra = [...views, view("x1", "solta", "outra", 0)];
    expect(names("", machines, extra).slice(-1)).toEqual(["solta|outra"]);
  });

  test("sem pastas, lista vazia", () => {
    expect(names("", machines, [])).toEqual([]);
  });
});

describe("stepActive", () => {
  test("↓ avança e para no último", () => {
    expect(stepActive(0, 3, "ArrowDown")).toBe(1);
    expect(stepActive(2, 3, "ArrowDown")).toBe(2);
  });

  test("↑ volta e para no primeiro", () => {
    expect(stepActive(2, 3, "ArrowUp")).toBe(1);
    expect(stepActive(0, 3, "ArrowUp")).toBe(0);
  });

  test("sem item ativo (-1), ↓ vai ao primeiro e ↑ fica sem ativo", () => {
    expect(stepActive(-1, 3, "ArrowDown")).toBe(0);
    expect(stepActive(-1, 3, "ArrowUp")).toBe(-1);
  });

  test("Home e End não mexem (no campo de texto eles movem o cursor)", () => {
    expect(stepActive(1, 4, "Home")).toBe(1);
    expect(stepActive(1, 4, "End")).toBe(1);
  });

  test("lista vazia fica sem item ativo", () => {
    expect(stepActive(-1, 0, "ArrowDown")).toBe(-1);
    expect(stepActive(0, 0, "ArrowUp")).toBe(-1);
  });

  test("outra tecla não mexe", () => {
    expect(stepActive(1, 3, "a")).toBe(1);
  });
});

describe("initialActive", () => {
  test("com projetos, o primeiro já vem ativo (Enter escolhe ele)", () => {
    expect(initialActive(3)).toBe(0);
  });

  test("sem projetos, nada vem ativo (Enter não abre \"Outra pasta…\" sem querer)", () => {
    expect(initialActive(0)).toBe(-1);
  });
});
