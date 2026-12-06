import { afterEach, describe, expect, test, vi } from "vitest";
import { onDemand, single } from "./lazy";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("onDemand", () => {
  test("devolve o módulo carregado e não avisa nada", async () => {
    const mod = { open: () => 1 };
    const onError = vi.fn();
    await expect(onDemand(async () => mod, "as configurações", onError)).resolves.toBe(mod);
    expect(onError).not.toHaveBeenCalled();
  });

  test("falha de carga (chunk que não veio) devolve null e diz o que não abriu, em português", async () => {
    const onError = vi.fn();
    const err = new Error("Failed to fetch dynamically imported module");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(onDemand(() => Promise.reject(err), "o navegador de pastas", onError)).resolves.toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    const msg = onError.mock.calls[0][0] as string;
    expect(msg).toContain("o navegador de pastas");
    expect(msg).toMatch(/Recarregue a página/);
    expect(msg).not.toContain("Failed to fetch"); // o erro técnico vai para o console, não para a tela
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("o navegador de pastas"), err);
  });

  test("o aviso é de quem chama: uma falha no próprio aviso não vira erro solto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      onDemand(() => Promise.reject(new Error("x")), "o editor", () => {
        throw new Error("sem DOM");
      }),
    ).resolves.toBeNull();
  });
});

// Dois toques no ⚙ enquanto o pedaço das configurações ainda chega abririam dois diálogos, um em cima do outro.
describe("single", () => {
  // Uma carga que só termina quando o teste manda.
  function gate(): { run: () => Promise<void>; calls: () => number; finish: () => void; fail: () => void } {
    let n = 0;
    let done: (() => void) | null = null;
    let bad: (() => void) | null = null;
    return {
      run: () => {
        n++;
        return new Promise<void>((res, rej) => {
          done = res;
          bad = () => rej(new Error("x"));
        });
      },
      calls: () => n,
      finish: () => done?.(),
      fail: () => bad?.(),
    };
  }

  test("o segundo pedido durante a carga não abre outra vez: devolve a mesma espera", async () => {
    const g = gate();
    const open = single(g.run);
    const a = open();
    const b = open();
    expect(g.calls()).toBe(1);
    expect(b).toBe(a);
    g.finish();
    await a;
  });

  test("depois que a carga termina, um pedido novo roda de novo", async () => {
    const g = gate();
    const open = single(g.run);
    const a = open();
    g.finish();
    await a;
    const c = open();
    expect(g.calls()).toBe(2);
    g.finish();
    await c;
  });

  test("uma carga que falha também libera o próximo pedido", async () => {
    const g = gate();
    const open = single(g.run);
    const a = open();
    g.fail();
    await expect(a).rejects.toThrow("x");
    void open();
    expect(g.calls()).toBe(2);
  });

  test("os argumentos do primeiro pedido valem; os do pedido ignorado não chegam", async () => {
    const seen: string[] = [];
    let release!: () => void;
    const open = single((who: string) => {
      seen.push(who);
      return new Promise<void>((res) => {
        release = res;
      });
    });
    const a = open("primeiro");
    void open("segundo");
    release();
    await a;
    expect(seen).toEqual(["primeiro"]);
  });
});
