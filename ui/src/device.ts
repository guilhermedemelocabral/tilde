// O que a tela pede ao aparelho: ler a área de transferência e abrir um endereço fora do Tilde.
//
// No aplicativo Android a WebView não abre endereço de fora (MainActivity.kt barra tudo que não é o motor) e não
// tem a pergunta de permissão da área de transferência. Por isso o aplicativo põe na página a ponte
// window.TildeNative, e a tela a usa quando ela existe. No navegador valem as APIs da página.

// A ponte do aplicativo (MainActivity.kt, TildeBridge). Os nomes são os métodos do Kotlin.
export interface DeviceBridge {
  clipboardText(): string; // "" com a área de transferência vazia ou sem texto
  setClipboardText(text: string): boolean;
  openExternal(url: string): boolean; // só http e https; false sem navegador no aparelho
}

export function deviceBridge(): DeviceBridge | null {
  const b = (globalThis as { TildeNative?: Partial<DeviceBridge> }).TildeNative;
  if (!b || typeof b.clipboardText !== "function" || typeof b.setClipboardText !== "function" || typeof b.openExternal !== "function") {
    return null;
  }
  return b as DeviceBridge;
}

// Só http e https saem do Tilde: o endereço vem do texto da tela do terminal, que qualquer programa escreve.
export function isWebUrl(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url);
}

export interface ReadEnv {
  bridge: Pick<DeviceBridge, "clipboardText"> | null;
  readText: (() => Promise<string>) | undefined; // navigator.clipboard.readText
}

// O texto da área de transferência ("" se vazia). null: este aparelho não deixa a página ler (http sem aplicativo,
// permissão negada); aí a tela abre a caixa de colar (term-paste.ts).
export async function readClipboard(env: ReadEnv): Promise<string | null> {
  if (env.bridge) {
    try {
      return env.bridge.clipboardText();
    } catch {
      // a ponte falhou: tenta a API da página
    }
  }
  if (!env.readText) return null;
  try {
    return await env.readText();
  } catch {
    return null;
  }
}

export function pageReadEnv(): ReadEnv {
  const clip = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return { bridge: deviceBridge(), readText: clip?.readText ? () => clip.readText() : undefined };
}

export interface OpenEnv {
  bridge: Pick<DeviceBridge, "openExternal"> | null;
  open: (url: string) => void; // aba nova no navegador
}

// Abre url no navegador do aparelho. Devolve false se não é http(s), se o aplicativo não achou navegador ou se a
// ponte falhou (quem chama mostra o aviso).
export function openExternal(url: string, env: OpenEnv): boolean {
  if (!isWebUrl(url)) return false;
  if (env.bridge) {
    try {
      return env.bridge.openExternal(url);
    } catch {
      return false;
    }
  }
  env.open(url);
  return true;
}

export function pageOpenEnv(): OpenEnv {
  return {
    bridge: deviceBridge(),
    // noopener: a página aberta não ganha referência à tela do Tilde.
    open: (url) => void window.open(url, "_blank", "noopener,noreferrer"),
  };
}
