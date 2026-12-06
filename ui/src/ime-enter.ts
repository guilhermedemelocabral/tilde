// Enter do teclado virtual (Gboard) no terminal. O campo de digitação do xterm é um textarea, e no Android o
// Enter do teclado virtual chega de dois jeitos que o xterm manda errado ao programa (medido em 05/12 no
// aplicativo, tecla por tecla do Gboard):
//
//  1. Com a palavra ainda em composição ("ok" e Enter), o teclado entrega a palavra e a quebra de linha juntas
//     (compositionend "ok\n") e o xterm envia "ok\n". Programa em modo cru (os agentes) lê \n como Ctrl+J, que
//     quebra a linha em vez de enviar. O certo é o que a tecla Enter manda: \r.
//  2. Depois de um espaço ou ponto ("ok " e Enter), vem um keydown 229 e, no mesmo instante, o keydown do Enter
//     (13). O xterm manda \r, esvazia o textarea e, ao conferir o 229, acha que um caractere foi apagado: manda
//     um apagar (\x7f) que ninguém digitou.
//
// Aqui só as regras, sem DOM: o terminal avisa o fim de composição e as teclas, e passa cada dado por data().

// keyCode que o navegador dá às teclas de um teclado com composição.
export const IME_KEYCODE = 229;
const ENTER_KEYCODE = 13;
// O 229 e o Enter chegam com 0 a 1 ms de distância (medido); 50 ms cobre um aparelho lento.
export const IME_ENTER_GAP_MS = 50;
// O apagar indevido sai no temporizador de 0 ms do xterm; 100 ms é menos do que alguém leva para tocar em apagar.
export const IME_DEL_WINDOW_MS = 100;
// O xterm envia o texto composto num temporizador de 0 ms depois do compositionend.
const COMPOSED_WINDOW_MS = 250;

const DEL = "\x7f";

export interface ImeEnter {
  // Fim de composição no textarea do terminal (o texto que o teclado entregou).
  compositionEnd(data: string): void;
  // keydown no textarea, antes de o xterm tratar: keyCode e o texto do textarea nesse instante.
  keyDown(keyCode: number, value: string): void;
  // O dado que o xterm quer enviar. Devolve o que enviar; null descarta.
  data(d: string): string | null;
}

// clearInput: esvazia o textarea depois de um Enter que veio em composição. O xterm já faz isso no Enter comum;
// sem isso a palavra enviada fica no campo e o apagar seguinte do teclado mexe nela, e não no programa.
export function createImeEnter(now: () => number, clearInput: () => void = () => {}): ImeEnter {
  let composed: { text: string; at: number } | null = null;
  let imeKeyAt: number | null = null;
  let dropDelUntil: number | null = null;

  return {
    compositionEnd(data) {
      composed = data.includes("\n") ? { text: data, at: now() } : null;
    },
    keyDown(keyCode, value) {
      if (keyCode === IME_KEYCODE) {
        imeKeyAt = now();
        return;
      }
      if (keyCode === ENTER_KEYCODE && value !== "" && imeKeyAt !== null && now() - imeKeyAt <= IME_ENTER_GAP_MS) {
        dropDelUntil = now() + IME_DEL_WINDOW_MS;
      }
      imeKeyAt = null;
    },
    data(d) {
      if (composed !== null) {
        const c = composed;
        composed = null;
        if (d === c.text && now() - c.at <= COMPOSED_WINDOW_MS) {
          clearInput();
          return d.replace(/\n/g, "\r");
        }
      }
      if (dropDelUntil !== null && d !== "\r") {
        const until = dropDelUntil;
        dropDelUntil = null;
        if (d === DEL && now() <= until) return null;
      }
      return d;
    },
  };
}

// Liga as regras ao textarea do terminal (chamar depois de term.open()). Os ganchos ficam em root, um elemento
// que contém o textarea, na fase de captura: assim rodam antes dos ganchos do xterm, que também são de captura
// e estão no próprio textarea (o do Enter esvazia o campo, e a regra 2 precisa ver o texto de antes).
export function watchImeEnter(root: HTMLElement, ta: HTMLTextAreaElement, ime: ImeEnter): void {
  root.addEventListener("compositionend", (e) => void (e.target === ta && ime.compositionEnd(e.data ?? "")), true);
  root.addEventListener("keydown", (e) => void (e.target === ta && ime.keyDown(e.keyCode, ta.value)), true);
}
