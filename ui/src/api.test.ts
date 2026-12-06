import { afterEach, describe, expect, test, vi } from "vitest";
import {
  ApiError,
  attachQuery,
  clearToken,
  createWallLayout,
  deleteAlias,
  deleteWallLayout,
  getToken,
  getWall,
  listAliases,
  listDirs,
  listSessions,
  moveAlias,
  reconnectAlias,
  sessionAction,
  setSessionTitle,
  putWall,
  setSessionHarness,
  setToken,
  setUnauthorizedHandler,
  IMAGE_TIMEOUT_MS,
  uploadImage,
} from "./api";

afterEach(() => {
  clearToken();
  Reflect.deleteProperty(globalThis, "localStorage");
});

function setStorage(value: unknown): void {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
}

describe("token", () => {
  test("keeps the token in memory when storage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("storage bloqueado");
      },
    });
    setToken("abc");
    expect(getToken()).toBe("abc");
    clearToken();
    expect(getToken()).toBeNull();
  });

  test("keeps the token in memory when setItem throws", () => {
    setStorage({
      getItem: () => null,
      setItem: () => {
        throw new Error("cheio");
      },
      removeItem: () => {},
    });
    setToken("xyz");
    expect(getToken()).toBe("xyz");
  });

  test("writes to storage when available", () => {
    const data = new Map<string, string>();
    setStorage({
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v),
      removeItem: (k: string) => data.delete(k),
    });
    setToken("tok");
    expect(data.get("pier.token")).toBe("tok");
    expect(getToken()).toBe("tok");
    clearToken();
    expect(data.has("pier.token")).toBe(false);
    expect(getToken()).toBeNull();
  });
});

describe("401 tardio", () => {
  test("a late 401 from an old token does not wipe a newer token", async () => {
    const realFetch = globalThis.fetch;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    globalThis.fetch = (async () => {
      await gate;
      return new Response(JSON.stringify({ error: { code: "unauthorized", message: "x" } }), { status: 401 });
    }) as typeof fetch;

    let handlerCalls = 0;
    setUnauthorizedHandler(() => {
      handlerCalls++;
    });
    try {
      setToken("A");
      const pending = listSessions();
      setToken("B");
      release();
      await expect(pending).rejects.toMatchObject({ status: 401 });
      expect(getToken()).toBe("B");
      expect(handlerCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
      setUnauthorizedHandler(null);
    }
  });
});

// U2: uma chamada presa não segura a tela: aborta em 8 s e vira erro de rede.
describe("tempo limite", () => {
  test("mutação presa segue pendente em 8 s e aborta em 20 s", async () => {
    vi.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("abortado", "AbortError")));
      })) as typeof fetch;
    try {
      let outcome: unknown = "pendente";
      deleteAlias("ryzen").then(
        () => {
          outcome = "ok";
        },
        (e: unknown) => {
          outcome = e;
        },
      );
      await vi.advanceTimersByTimeAsync(8_000);
      expect(outcome).toBe("pendente");
      await vi.advanceTimersByTimeAsync(11_999);
      expect(outcome).toBe("pendente");
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toBeInstanceOf(ApiError);
      expect(outcome).toMatchObject({ code: "network" });
    } finally {
      globalThis.fetch = realFetch;
      vi.useRealTimers();
    }
  });

  test("chamada presa é abortada em 8 s e vira erro de rede", async () => {
    vi.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("abortado", "AbortError")));
      })) as typeof fetch;
    try {
      let outcome: unknown = "pendente";
      listAliases().then(
        () => {
          outcome = "ok";
        },
        (e: unknown) => {
          outcome = e;
        },
      );
      await vi.advanceTimersByTimeAsync(7_999);
      expect(outcome).toBe("pendente");
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toBeInstanceOf(ApiError);
      expect(outcome).toMatchObject({ code: "network" });
    } finally {
      globalThis.fetch = realFetch;
      vi.useRealTimers();
    }
  });
});

describe("getPublicKey", () => {
  function mockFetch(status: number, body: unknown): void {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  }

  // A resposta vale para a página inteira: cada teste pede um módulo novo (sem a resposta guardada do
  // anterior) em vez de a api exportar um reset só para os testes.
  async function fresh(): Promise<typeof import("./api")> {
    vi.resetModules();
    return await import("./api");
  }

  test("200 devolve a chave", async () => {
    const { getPublicKey } = await fresh();
    const realFetch = globalThis.fetch;
    try {
      mockFetch(200, { publicKey: "ssh-ed25519 AAAA pier" });
      await expect(getPublicKey()).resolves.toBe("ssh-ed25519 AAAA pier");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("404 not_found devolve null (motor sem chave própria)", async () => {
    const { getPublicKey } = await fresh();
    const realFetch = globalThis.fetch;
    try {
      mockFetch(404, { error: { code: "not_found", message: "este motor não tem chave própria" } });
      await expect(getPublicKey()).resolves.toBeNull();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("500 lança ApiError", async () => {
    const { ApiError, getPublicKey } = await fresh();
    const realFetch = globalThis.fetch;
    try {
      mockFetch(500, { error: { code: "internal", message: "falhou" } });
      await expect(getPublicKey()).rejects.toBeInstanceOf(ApiError);
      await expect(getPublicKey()).rejects.toMatchObject({ status: 500, code: "internal" });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // O 404 é a resposta normal de um motor sem chave própria (o do VPS): uma vez sabida, a tela não pergunta
  // de novo (nem ao abrir ⚙).
  test("404 vale para a página: a segunda chamada não faz novo pedido", async () => {
    const { getPublicKey } = await fresh();
    const realFetch = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = (async () => {
        calls++;
        return new Response(JSON.stringify({ error: { code: "not_found", message: "x" } }), { status: 404, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      await expect(getPublicKey()).resolves.toBeNull();
      await expect(getPublicKey()).resolves.toBeNull();
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("chamadas ao mesmo tempo dividem o mesmo pedido", async () => {
    const { getPublicKey } = await fresh();
    const realFetch = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = (async () => {
        calls++;
        return new Response(JSON.stringify({ publicKey: "ssh-ed25519 AAAA pier" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      const [a, b] = await Promise.all([getPublicKey(), getPublicKey()]);
      expect([a, b]).toEqual(["ssh-ed25519 AAAA pier", "ssh-ed25519 AAAA pier"]);
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("erro não fica guardado: a próxima chamada tenta de novo", async () => {
    const { ApiError, getPublicKey } = await fresh();
    const realFetch = globalThis.fetch;
    try {
      mockFetch(500, { error: { code: "internal", message: "falhou" } });
      await expect(getPublicKey()).rejects.toBeInstanceOf(ApiError);
      mockFetch(404, { error: { code: "not_found", message: "x" } });
      await expect(getPublicKey()).resolves.toBeNull();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("pastas e harness", () => {
  test("listDirs monta a URL com o caminho codificado", async () => {
    const realFetch = globalThis.fetch;
    let url = "";
    let init: RequestInit | undefined;
    globalThis.fetch = (async (u: string, i?: RequestInit) => {
      url = u;
      init = i;
      return new Response(JSON.stringify({ path: "/home/u/a b", parent: "/home/u", dirs: [], truncated: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      await expect(listDirs("ryzen", "~/a b")).resolves.toEqual({
        path: "/home/u/a b",
        parent: "/home/u",
        dirs: [],
        truncated: false,
      });
      expect(url).toBe("/api/aliases/ryzen/dirs?path=~%2Fa%20b");
      expect(init?.method).toBe("GET");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("setSessionHarness faz POST com o lançador", async () => {
    const realFetch = globalThis.fetch;
    let url = "";
    let init: RequestInit | undefined;
    globalThis.fetch = (async (u: string, i?: RequestInit) => {
      url = u;
      init = i;
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    try {
      await expect(setSessionHarness("w1", "s1", "claude")).resolves.toBeUndefined();
      expect(url).toBe("/api/workspaces/w1/sessions/s1/harness");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe('{"launcher":"claude"}');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("listDirs espera até 20 s", async () => {
    vi.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("abortado", "AbortError")));
      })) as typeof fetch;
    try {
      let outcome: unknown = "pendente";
      listDirs("ryzen", "/").then(
        () => {
          outcome = "ok";
        },
        (e: unknown) => {
          outcome = e;
        },
      );
      await vi.advanceTimersByTimeAsync(8_000);
      expect(outcome).toBe("pendente");
      await vi.advanceTimersByTimeAsync(11_999);
      expect(outcome).toBe("pendente");
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toBeInstanceOf(ApiError);
      expect(outcome).toMatchObject({ code: "network" });
    } finally {
      globalThis.fetch = realFetch;
      vi.useRealTimers();
    }
  });
});

describe("máquinas, títulos e mover", () => {
  function fake(status: number, body: unknown, seen: { url: string; init?: RequestInit }): void {
    globalThis.fetch = (async (u: string, i?: RequestInit) => {
      seen.url = u;
      seen.init = i;
      if (status === 204) return new Response(null, { status: 204 });
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  }

  test("listSessions devolve máquinas e pastas", async () => {
    const realFetch = globalThis.fetch;
    const seen: { url: string; init?: RequestInit } = { url: "" };
    fake(200, { machines: [{ alias: "ryzen", error: "" }], workspaces: [] }, seen);
    try {
      await expect(listSessions()).resolves.toEqual({ machines: [{ alias: "ryzen", error: "" }], workspaces: [] });
      expect(seen.url).toBe("/api/sessions");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("moveAlias faz POST com o delta e aceita 204", async () => {
    const realFetch = globalThis.fetch;
    const seen: { url: string; init?: RequestInit } = { url: "" };
    fake(204, undefined, seen);
    try {
      await expect(moveAlias("ryzen", -1)).resolves.toBeUndefined();
      expect(seen.url).toBe("/api/aliases/ryzen/move");
      expect(seen.init?.method).toBe("POST");
      expect(seen.init?.body).toBe('{"delta":-1}');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("setSessionTitle faz POST com o título", async () => {
    const realFetch = globalThis.fetch;
    const seen: { url: string; init?: RequestInit } = { url: "" };
    fake(204, undefined, seen);
    try {
      await expect(setSessionTitle("w1", "s1", "x")).resolves.toBeUndefined();
      expect(seen.url).toBe("/api/workspaces/w1/sessions/s1/title");
      expect(seen.init?.method).toBe("POST");
      expect(seen.init?.body).toBe('{"title":"x"}');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("mural", () => {
  function mockFetch(status: number, body: unknown, seen: { url: string; init?: RequestInit }): void {
    globalThis.fetch = (async (u: string, i?: RequestInit) => {
      seen.url = u;
      seen.init = i;
      if (status === 204) return new Response(null, { status: 204 });
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  }

  test("attachQuery com e sem ignoreSize", () => {
    expect(attachQuery(120, 40, false)).toBe("?cols=120&rows=40");
    expect(attachQuery(80, 24, true)).toBe("?cols=80&rows=24&ignoreSize=1");
  });

  test("getWall lê presets, layouts e o mural", async () => {
    const realFetch = globalThis.fetch;
    const seen: { url: string; init?: RequestInit } = { url: "" };
    const body = {
      presets: [{ id: "p4", name: "2x2", cols: 2, rows: 2, merges: [] }],
      layouts: [],
      wall: { layoutId: "p4", slots: [] },
    };
    try {
      mockFetch(200, body, seen);
      await expect(getWall()).resolves.toEqual(body);
      expect(seen.url).toBe("/api/wall");
      expect(seen.init?.method).toBe("GET");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("putWall manda o mural e devolve o gravado", async () => {
    const realFetch = globalThis.fetch;
    const seen: { url: string; init?: RequestInit } = { url: "" };
    try {
      mockFetch(200, { wall: { layoutId: "p6", slots: [{ wsId: "w1", sid: "s1" }, null] } }, seen);
      await expect(
        putWall({ layoutId: "p6", slots: [{ wsId: "w1", sid: "s1" }, null] }),
      ).resolves.toEqual({ layoutId: "p6", slots: [{ wsId: "w1", sid: "s1" }, null] });
      expect(seen.url).toBe("/api/wall");
      expect(seen.init?.method).toBe("PUT");
      expect(seen.init?.body).toBe('{"layoutId":"p6","slots":[{"wsId":"w1","sid":"s1"},null]}');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("createWallLayout e deleteWallLayout", async () => {
    const realFetch = globalThis.fetch;
    const seen: { url: string; init?: RequestInit } = { url: "" };
    const input = { name: "Meu", cols: 3, rows: 2, merges: [{ r: 0, c: 0, h: 1, w: 2 }] };
    const layout = { id: "a1b2c3d4", ...input };
    try {
      mockFetch(201, layout, seen);
      await expect(createWallLayout(input)).resolves.toEqual(layout);
      expect(seen.url).toBe("/api/wall/layouts");
      expect(seen.init?.method).toBe("POST");
      expect(seen.init?.body).toBe(JSON.stringify(input));

      mockFetch(204, undefined, seen);
      await expect(deleteWallLayout("a1b2c3d4")).resolves.toBeUndefined();
      expect(seen.url).toBe("/api/wall/layouts/a1b2c3d4");
      expect(seen.init?.method).toBe("DELETE");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("sessionAction com keepalive", () => {
  test("keepalive pede ao navegador que o pedido sobreviva à página (despejo no pagehide)", async () => {
    const realFetch = globalThis.fetch;
    let init: RequestInit | undefined;
    try {
      globalThis.fetch = (async (_url: unknown, i?: RequestInit) => {
        init = i;
        return new Response(null, { status: 204 });
      }) as typeof fetch;
      await sessionAction("w1", "s1", "archive", { keepalive: true });
      expect(init?.keepalive).toBe(true);
      await sessionAction("w1", "s1", "archive");
      expect(init?.keepalive).toBeFalsy();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("uploadImage", () => {
  test("manda os bytes da imagem crus, com o tipo dela, e devolve o caminho na máquina", async () => {
    const realFetch = globalThis.fetch;
    let url: unknown;
    let init: RequestInit | undefined;
    try {
      setToken("tok-1");
      globalThis.fetch = (async (u: unknown, i?: RequestInit) => {
        url = u;
        init = i;
        return new Response(JSON.stringify({ path: "/root/.cache/tilde/imagens/a.png" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;
      const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
      await expect(uploadImage("w 1", blob)).resolves.toBe("/root/.cache/tilde/imagens/a.png");
      expect(url).toBe("/api/workspaces/w%201/images");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(blob);
      const headers = init?.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBe("image/png");
      expect(headers["Authorization"]).toBe("Bearer tok-1");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("blob sem tipo vai como octet-stream (o motor confere pelos bytes)", async () => {
    const realFetch = globalThis.fetch;
    let init: RequestInit | undefined;
    try {
      globalThis.fetch = (async (_u: unknown, i?: RequestInit) => {
        init = i;
        return new Response(JSON.stringify({ path: "/x.png" }), { status: 201 });
      }) as typeof fetch;
      await uploadImage("w1", new Blob([new Uint8Array([1])]));
      expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/octet-stream");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("espera mais que uma mutação comum: a foto sobe pela rede do celular", async () => {
    vi.useFakeTimers();
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("abortado", "AbortError")));
      })) as typeof fetch;
    try {
      let outcome: unknown = "pendente";
      uploadImage("w1", new Blob([new Uint8Array([1])], { type: "image/png" })).then(
        () => {
          outcome = "ok";
        },
        (e: unknown) => {
          outcome = e;
        },
      );
      await vi.advanceTimersByTimeAsync(IMAGE_TIMEOUT_MS - 1);
      expect(outcome).toBe("pendente");
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toMatchObject({ code: "network" });
      expect(IMAGE_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
    } finally {
      globalThis.fetch = realFetch;
      vi.useRealTimers();
    }
  });

  test("413 do motor vira ApiError com a mensagem dele", async () => {
    const realFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: { code: "too_large", message: "imagem maior que 10 MB" } }), { status: 413 })) as typeof fetch;
      await expect(uploadImage("w1", new Blob([new Uint8Array([1])]))).rejects.toMatchObject({ status: 413, message: "imagem maior que 10 MB" });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("reconnectAlias", () => {
  test("POSTs para /api/aliases/{name}/reconnect escapando o nome e devolve o resultado", async () => {
    const realFetch = globalThis.fetch;
    let url = "";
    let method = "";
    try {
      globalThis.fetch = (async (u: unknown, i?: RequestInit) => {
        url = String(u);
        method = i?.method ?? "";
        return new Response(JSON.stringify({ result: "ok", detail: "" }), { status: 200 });
      }) as typeof fetch;
      setToken("tok");
      const r = await reconnectAlias("ryzen");
      expect(method).toBe("POST");
      expect(url).toBe("/api/aliases/ryzen/reconnect");
      expect(r).toEqual({ result: "ok", detail: "" });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
