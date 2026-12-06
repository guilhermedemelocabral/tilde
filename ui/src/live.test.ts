import { describe, expect, test } from "vitest";
import { freshMessages } from "./live";

describe("freshMessages: só o que é novo vai para a região viva", () => {
  test("a primeira vez, tudo é novo", () => {
    const r = freshMessages(new Set(), ["vps: sem rota"]);
    expect(r.text).toBe("vps: sem rota");
    expect([...r.seen]).toEqual(["vps: sem rota"]);
  });

  test("a mesma mensagem na repintura seguinte não é anunciada de novo", () => {
    const first = freshMessages(new Set(), ["vps: sem rota"]);
    const again = freshMessages(first.seen, ["vps: sem rota"]);
    expect(again.text).toBe("");
    expect([...again.seen]).toEqual(["vps: sem rota"]);
  });

  test("uma segunda máquina caída anuncia só a nova", () => {
    const first = freshMessages(new Set(), ["vps: sem rota"]);
    const r = freshMessages(first.seen, ["vps: sem rota", "mini: recusou"]);
    expect(r.text).toBe("mini: recusou");
  });

  test("várias novas juntas, na ordem, separadas por ponto", () => {
    const r = freshMessages(new Set(), ["vps: sem rota", "mini: recusou"]);
    expect(r.text).toBe("vps: sem rota. mini: recusou");
  });

  test("a máquina que voltou e caiu de novo é anunciada de novo", () => {
    const down = freshMessages(new Set(), ["vps: sem rota"]);
    const up = freshMessages(down.seen, []);
    expect(up.text).toBe("");
    expect(up.seen.size).toBe(0);
    expect(freshMessages(up.seen, ["vps: sem rota"]).text).toBe("vps: sem rota");
  });

  test("mensagem repetida na mesma lista conta uma vez", () => {
    expect(freshMessages(new Set(), ["vps: x", "vps: x"]).text).toBe("vps: x");
  });

  test("a mudança do texto do erro é uma mensagem nova", () => {
    const first = freshMessages(new Set(), ["vps: sem rota"]);
    expect(freshMessages(first.seen, ["vps: recusou"]).text).toBe("vps: recusou");
  });
});
