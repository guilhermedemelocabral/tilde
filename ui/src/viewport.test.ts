import { afterEach, describe, expect, test } from "vitest";
import { followVisualViewport, isPinched, viewportHeight } from "./viewport";

type Listener = () => void;

function stubViewport(vv: { height: number; scale: number } | undefined): Map<string, Listener[]> {
  const listeners = new Map<string, Listener[]>();
  if (vv === undefined) {
    Reflect.deleteProperty(globalThis, "visualViewport");
    return listeners;
  }
  Object.defineProperty(globalThis, "visualViewport", {
    configurable: true,
    value: {
      ...vv,
      addEventListener(type: string, fn: Listener) {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
    },
  });
  return listeners;
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "visualViewport");
  Reflect.deleteProperty(globalThis, "document");
});

describe("viewport", () => {
  test("usa a altura do visualViewport quando existe", () => {
    expect(viewportHeight(412.4, 800)).toBe(412);
  });

  test("sem visualViewport ou com valor inválido, vale a janela", () => {
    expect(viewportHeight(undefined, 800)).toBe(800);
    expect(viewportHeight(0, 800)).toBe(800);
    expect(viewportHeight(Number.NaN, 800)).toBe(800);
  });

  test("pinça: escala diferente de 1 (mais de 0,01) não acompanha", () => {
    expect(isPinched(1)).toBe(false);
    expect(isPinched(1.005)).toBe(false);
    expect(isPinched(1.02)).toBe(true);
    expect(isPinched(0.9)).toBe(true);
    expect(isPinched(undefined)).toBe(false);
  });

  test("followVisualViewport chama onChange logo na primeira vez (a ordem de montagem depende disso)", () => {
    stubViewport({ height: 500, scale: 1 });
    const styles = new Map<string, string>();
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement: { style: { setProperty: (k: string, v: string) => styles.set(k, v) } } },
    });
    let calls = 0;
    followVisualViewport(() => {
      calls += 1;
    });
    expect(calls).toBe(1);
    expect(styles.get("--app-h")).toBe("500px");
  });

  test("com pinça ativa, o evento não mexe no layout nem chama onChange", () => {
    const vv = { height: 500, scale: 2 };
    const listeners = stubViewport(vv);
    let calls = 0;
    followVisualViewport(() => {
      calls += 1;
    });
    expect(calls).toBe(0);
    for (const fn of listeners.get("resize") ?? []) fn();
    expect(calls).toBe(0);
  });
});
