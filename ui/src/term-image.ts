// Imagem para o agente: Ctrl+V com imagem num terminal (o principal e os quadros do Mural) e o clipe da barra de
// teclas. A tela grava o arquivo na máquina da tarefa e digita o caminho. As regras ficam em image-paste.ts.
import { uploadImage } from "./api";
import { encodeType, fitWithin, IMAGE_MAX_BYTES, IMAGE_MAX_EDGE, pastedImages, savedNotTyped, sendFailed, SENDING, typedPaths } from "./image-paste";
import { showToast } from "./toast";

export interface ImageTarget {
  wsId: string; // pasta da tarefa: a imagem vai para a máquina dela
  // Ainda é a mesma tarefa (o terminal principal troca de aba enquanto a imagem sobe).
  current(): boolean;
  // Digita o texto como colagem (com os marcadores, se o programa pediu). false: socket fechado.
  paste(text: string): boolean;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("não consegui converter a imagem"))), type, quality);
  });
}

// Foto com lado maior que IMAGE_MAX_EDGE é reduzida; o que já cabe vai como está (bytes originais).
async function prepare(file: Blob): Promise<Blob> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    // O navegador não abre (formato raro): manda como está e o motor confere.
    if (file.size <= IMAGE_MAX_BYTES) return file;
    throw new Error("imagem maior que 10 MB");
  }
  try {
    const fit = fitWithin(bmp.width, bmp.height, IMAGE_MAX_EDGE);
    if (fit === null && file.size <= IMAGE_MAX_BYTES) return file;
    const size = fit ?? { w: bmp.width, h: bmp.height };
    const canvas = document.createElement("canvas");
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("não consegui reduzir a imagem");
    ctx.drawImage(bmp, 0, 0, size.w, size.h);
    let out = await toBlob(canvas, encodeType(file.type), 0.9);
    if (out.size > IMAGE_MAX_BYTES) out = await toBlob(canvas, "image/jpeg", 0.85);
    if (out.size > IMAGE_MAX_BYTES) throw new Error("imagem maior que 10 MB");
    return out;
  } finally {
    bmp.close();
  }
}

// Sobe as imagens e digita os caminhos. Se a pessoa trocou de tarefa ou o terminal fechou no meio, o aviso
// mostra onde a imagem ficou.
export async function sendImages(files: Blob[], target: ImageTarget): Promise<void> {
  if (files.length === 0) return;
  const sending = showToast(SENDING);
  try {
    const paths: string[] = [];
    for (const f of files) paths.push(await uploadImage(target.wsId, await prepare(f)));
    if (target.current() && target.paste(typedPaths(paths))) return;
    showToast(savedNotTyped(paths), { ms: 10000 });
  } catch (e) {
    showToast(sendFailed(e instanceof Error ? e.message : String(e)), { ms: 6000, alert: true });
  } finally {
    sending.close();
  }
}

// Ctrl+V com imagem (e sem texto) dentro de root: a colagem é segurada antes do xterm (que só colaria o texto,
// vazio) e a imagem vai para a máquina. Colagem de texto segue para o xterm como sempre.
export function wireImagePaste(root: HTMLElement, target: () => ImageTarget | null): void {
  root.addEventListener(
    "paste",
    (e) => {
      const files = pastedImages(e.clipboardData);
      if (files.length === 0) return;
      const t = target();
      if (t === null) return;
      e.preventDefault();
      e.stopPropagation();
      void sendImages(files, t);
    },
    { capture: true },
  );
}

// Um campo de arquivo escondido para a página toda: no APK, o toque nele abre a galeria (MainActivity).
let picker: HTMLInputElement | null = null;
let onPicked: ((files: File[]) => void) | null = null;

// Abre o seletor de imagens. Chamar dentro do toque (o navegador só abre o seletor num gesto).
export function pickImages(done: (files: File[]) => void): void {
  if (picker === null || !picker.isConnected) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.hidden = true;
    input.setAttribute("aria-hidden", "true");
    input.tabIndex = -1;
    input.addEventListener("change", () => {
      const files = Array.from(input.files ?? []);
      input.value = "";
      const cb = onPicked;
      onPicked = null;
      if (cb && files.length > 0) cb(files);
    });
    document.body.append(input);
    picker = input;
  }
  onPicked = done;
  picker.click();
}
