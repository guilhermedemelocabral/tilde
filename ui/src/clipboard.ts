// Copiar do terminal para a área de transferência do aparelho.
//
// O tmux fica com o arrasto do mouse (mouse on): seleciona, copia para o buffer dele e, com set-clipboard external
// e terminal-features xterm*:clipboard (o padrão do tmux 3.4 e 3.5), manda o texto ao terminal de fora como OSC 52.
// O xterm.js ignora OSC 52 sem um gancho; osc52Text lê a sequência e copyText grava.
//
// A web no PC é http num IP da Tailscale: não é contexto seguro, então navigator.clipboard não existe. Ali só o
// execCommand("copy") funciona, e só logo depois de um gesto (medido: vale até pelo menos 1,5 s depois do clique;
// sem gesto, recusa). O OSC 52 chega uns 100 a 300 ms depois de soltar o mouse, dentro dessa janela.
import { deviceBridge } from "./device";
import { ANY_SCHEME, WRAP_SLACK } from "./screen-links";

// Avisos (toast) depois de copiar.
export const COPIED = "Copiado.";
export const COPY_FAILED = "Não consegui copiar. Segure Shift, selecione com o mouse e aperte Ctrl+C.";

// Teto do base64 aceito (cerca de 750 KB de texto): o bastante para um bloco de código grande.
export const OSC52_MAX = 1_000_000;

const SELECTION = /^[cpqs0-7]*$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

// data é o que vem depois de "52;": "<seleção>;<base64>". Devolve o texto, ou null quando não há o que copiar:
// pergunta ("?", que nunca se responde: o programa não lê a área de transferência), vazio, base64 inválido,
// seleção desconhecida ou acima do teto.
export function osc52Text(data: string): string | null {
  const i = data.indexOf(";");
  if (i < 0) return null;
  const sel = data.slice(0, i);
  const payload = data.slice(i + 1);
  if (!SELECTION.test(sel)) return null;
  if (payload === "" || payload === "?" || payload.length > OSC52_MAX) return null;
  if (!BASE64.test(payload)) return null;
  let bin: string;
  try {
    bin = atob(payload);
  } catch {
    return null;
  }
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  const text = new TextDecoder("utf-8").decode(bytes);
  return text === "" ? null : text;
}

const URL_START = /^https?:\/\/\S/;

// O tmux copia a tela fileira por fileira. Uma URL que o programa quebrou em várias fileiras (a de login do
// claude e do agy) chega com uma quebra de linha, e às vezes um recuo, no meio do endereço. Devolve a URL inteira
// quando text é só isso: começa com http(s)://, nenhuma fileira tem espaço no meio, nenhuma fileira seguinte
// começa outro endereço, e toda fileira menos a última vai até a borda da tela (cols). Senão devolve text como
// veio: lista de endereços, texto comum e endereço curto seguido de outra linha ficam intactos.
export function joinWrappedUrl(text: string, cols: number): string {
  const rows = text.split("\n").map((r) => r.trimEnd());
  while (rows.length > 0 && rows[0] === "") rows.shift();
  while (rows.length > 0 && rows[rows.length - 1] === "") rows.pop();
  if (rows.length < 2) return text;
  const parts = rows.map((r) => r.trim());
  if (!URL_START.test(parts[0])) return text;
  if (parts.some((p) => p === "" || /\s/.test(p))) return text;
  if (parts.slice(1).some((p) => ANY_SCHEME.test(p))) return text;
  const edge = cols - WRAP_SLACK;
  const middle = rows.slice(1, -1);
  // Com fileiras no meio, elas dão a largura; a primeira pode ser mais curta (o arrasto começou depois do recuo).
  const width = middle.length > 0 ? middle[0].length : rows[0].length;
  if (width < edge) return text;
  if (middle.some((r) => r.length !== width)) return text;
  if (rows[0].length > width || rows[rows.length - 1].length > width) return text;
  return parts.join("");
}

export interface CopyEnv {
  secure: boolean; // window.isSecureContext
  writeText: ((text: string) => Promise<void>) | undefined; // navigator.clipboard.writeText
  execCopy: (text: string) => boolean; // execCommand("copy") num textarea escondido
  native?: (text: string) => boolean; // a ponte do aplicativo (device.ts), quando existe
}

// Grava text: no aplicativo, pela ponte; senão a API do navegador quando a página é segura (localhost) e, se
// ela faltar ou recusar, o execCommand. Devolve se gravou.
export async function copyText(text: string, env: CopyEnv): Promise<boolean> {
  if (text === "") return false;
  if (env.native) {
    try {
      if (env.native(text)) return true;
    } catch {
      // a ponte falhou: segue pelos caminhos da página
    }
  }
  if (env.secure && env.writeText) {
    try {
      await env.writeText(text);
      return true;
    } catch {
      // sem foco ou sem permissão: tenta o caminho antigo
    }
  }
  return env.execCopy(text);
}

// execCommand("copy") num textarea fora da tela. O foco volta para quem o tinha (o textarea do xterm: sem isso
// o que se digita depois não chega ao terminal). host: onde o textarea entra; dentro de um diálogo modal tem de
// ser o próprio diálogo, porque o resto da página fica inerte e não aceita a seleção.
function execCopy(text: string, host: HTMLElement): boolean {
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
  host.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  back?.focus({ preventScroll: true });
  return ok;
}

// O ambiente de verdade da página. host: o diálogo modal de onde se copia, se houver (ver execCopy).
export function pageCopyEnv(host?: HTMLElement): CopyEnv {
  const clip = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  const bridge = deviceBridge();
  return {
    secure: typeof window !== "undefined" && window.isSecureContext,
    writeText: clip?.writeText ? (t) => clip.writeText(t) : undefined,
    execCopy: (t) => execCopy(t, host ?? document.body),
    native: bridge ? (t) => bridge.setClipboardText(t) : undefined,
  };
}
