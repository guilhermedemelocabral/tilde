import { describe, expect, test, vi } from "vitest";
import { deviceBridge, isWebUrl, openExternal, readClipboard, type DeviceBridge } from "./device";

const bridge = (over: Partial<DeviceBridge> = {}): DeviceBridge => ({
  clipboardText: () => "do aparelho",
  setClipboardText: () => true,
  openExternal: () => true,
  ...over,
});

describe("deviceBridge: a ponte que o aplicativo põe na página", () => {
  const g = globalThis as { TildeNative?: unknown };

  test("no navegador não existe", () => {
    delete g.TildeNative;
    expect(deviceBridge()).toBeNull();
  });

  test("no aplicativo é o objeto window.TildeNative", () => {
    const b = bridge();
    g.TildeNative = b;
    try {
      expect(deviceBridge()).toBe(b);
    } finally {
      delete g.TildeNative;
    }
  });

  test("objeto com esse nome e sem os três métodos não vale como ponte", () => {
    g.TildeNative = { clipboardText: () => "" };
    try {
      expect(deviceBridge()).toBeNull();
    } finally {
      delete g.TildeNative;
    }
  });
});

describe("isWebUrl: só http e https saem do Tilde", () => {
  test("http e https valem", () => {
    expect(isWebUrl("https://claude.com/cai/oauth/authorize?code=true")).toBe(true);
    expect(isWebUrl("http://example.com")).toBe(true);
  });

  test("outros esquemas, texto solto e vazio não valem", () => {
    for (const u of ["javascript:alert(1)", "file:///etc/passwd", "intent://x#Intent;end", "example.com", "", " https://x.y"]) {
      expect(isWebUrl(u)).toBe(false);
    }
  });
});

describe("readClipboard: o texto da área de transferência do aparelho", () => {
  test("no aplicativo vem pela ponte, sem tocar na API do navegador", async () => {
    const readText = vi.fn(async () => "do navegador");
    expect(await readClipboard({ bridge: bridge(), readText })).toBe("do aparelho");
    expect(readText).not.toHaveBeenCalled();
  });

  test("área de transferência vazia no aplicativo devolve vazio, não null", async () => {
    expect(await readClipboard({ bridge: bridge({ clipboardText: () => "" }), readText: undefined })).toBe("");
  });

  test("página segura sem aplicativo: a API do navegador", async () => {
    expect(await readClipboard({ bridge: null, readText: async () => "do navegador" })).toBe("do navegador");
  });

  test("a API recusa (sem permissão): null, para a tela abrir a caixa de colar", async () => {
    const readText = async (): Promise<string> => {
      throw new Error("NotAllowedError");
    };
    expect(await readClipboard({ bridge: null, readText })).toBeNull();
  });

  test("http num IP da Tailscale não tem API: null", async () => {
    expect(await readClipboard({ bridge: null, readText: undefined })).toBeNull();
  });

  test("a ponte estoura: tenta a API do navegador", async () => {
    const broken = bridge({
      clipboardText: () => {
        throw new Error("sem foco");
      },
    });
    expect(await readClipboard({ bridge: broken, readText: async () => "do navegador" })).toBe("do navegador");
  });
});

describe("openExternal: abre o endereço fora do Tilde", () => {
  test("no aplicativo, pela ponte (a WebView não abre endereço de fora)", () => {
    const b = bridge({ openExternal: vi.fn(() => true) });
    const open = vi.fn();
    expect(openExternal("https://example.com/a", { bridge: b, open })).toBe(true);
    expect(b.openExternal).toHaveBeenCalledWith("https://example.com/a");
    expect(open).not.toHaveBeenCalled();
  });

  test("no navegador, numa aba nova", () => {
    const open = vi.fn();
    expect(openExternal("https://example.com/a", { bridge: null, open })).toBe(true);
    expect(open).toHaveBeenCalledWith("https://example.com/a");
  });

  test("o que não é http nem https não abre em lugar nenhum", () => {
    const b = bridge({ openExternal: vi.fn(() => true) });
    const open = vi.fn();
    expect(openExternal("javascript:alert(1)", { bridge: b, open })).toBe(false);
    expect(b.openExternal).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  test("a ponte estoura: false, sem erro solto na tela", () => {
    const broken = bridge({
      openExternal: () => {
        throw new Error("Java exception");
      },
    });
    expect(openExternal("https://example.com/a", { bridge: broken, open: vi.fn() })).toBe(false);
  });

  test("a ponte não achou navegador: false", () => {
    expect(openExternal("https://example.com/a", { bridge: bridge({ openExternal: () => false }), open: vi.fn() })).toBe(false);
  });
});
