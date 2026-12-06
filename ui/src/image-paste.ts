// Colar e escolher imagem para o agente: as regras puras. A ligação com a página fica em term-image.ts.
//
// A imagem não passa pelo terminal (o xterm só cola texto): a tela grava o arquivo na máquina da tarefa
// (POST /api/workspaces/{id}/images, em ~/.cache/tilde/imagens) e digita o caminho, como quem arrasta um
// arquivo para o terminal. O agente lê o arquivo de lá.

// Teto do arquivo, igual ao do motor (images.Max).
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
// Lado maior depois de reduzir. Os modelos reduzem antes de ler; mandar mais só demora a subir.
export const IMAGE_MAX_EDGE = 2000;

// Avisos.
export const SENDING = "Enviando imagem…";
export const sendFailed = (why: string): string => `Não consegui enviar a imagem: ${why}`;
export const savedNotTyped = (paths: string[]): string =>
  `Imagem salva em ${paths.join(" ")}. O terminal não estava aberto para digitar o caminho.`;

interface ItemLike<F> {
  kind: string;
  type: string;
  getAsFile(): F | null;
}

// O que importa do DataTransfer do evento paste.
export interface ClipLike<F extends { type: string }> {
  getData(type: string): string;
  files?: ArrayLike<F> | null;
  items?: ArrayLike<ItemLike<F>> | null;
}

// Imagens de uma colagem. Só quando não há texto: se a área de transferência tem texto (uma célula de
// planilha vem com texto e imagem), o texto ganha e o xterm cola como sempre.
export function pastedImages<F extends { type: string }>(dt: ClipLike<F> | null | undefined): F[] {
  if (!dt || dt.getData("text/plain") !== "") return [];
  const isImage = (f: F | null): f is F => f !== null && f.type.startsWith("image/");
  const files = Array.from(dt.files ?? []).filter(isImage);
  if (files.length > 0) return files;
  return Array.from(dt.items ?? [])
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter(isImage);
}

// Tamanho reduzido para o lado maior caber em max, mantendo a proporção. null: já cabe.
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } | null {
  const edge = Math.max(w, h);
  if (edge <= max) return null;
  const k = max / edge;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

// Formato da imagem reduzida: foto (JPEG) continua JPEG; print e o resto viram PNG, que mantém o texto nítido.
export function encodeType(type: string): "image/png" | "image/jpeg" {
  return type === "image/jpeg" ? "image/jpeg" : "image/png";
}

const PLAIN = /^[A-Za-z0-9_@%+=:,./~-]+$/;

// O que a tela digita: os caminhos separados por espaço e um espaço no fim, sem Enter (a pessoa escreve o
// pedido junto). Caminho com espaço ou aspas vai entre aspas simples.
export function typedPaths(paths: string[]): string {
  const word = (p: string): string => (PLAIN.test(p) ? p : `'${p.replaceAll("'", `'\\''`)}'`);
  return paths.map(word).join(" ") + " ";
}
