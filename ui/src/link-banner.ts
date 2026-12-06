// Faixa "Reconectando… (tentativa n)" / "Conectando…" em cima do terminal (principal e quadros do Mural), com o
// aviso de que a digitação está bloqueada. Só DOM: o texto e o estado vêm de reconnect.ts (linkBanner e
// linkRecovered), que tem os testes.
import { h } from "./dom";
import { bannerSpeaks, linkBanner, linkRecovered, type BannerPlace, type LinkBanner, type LinkState } from "./reconnect";

export interface LinkBannerView {
  // Vai dentro de um pai posicionado (position: relative ou absolute): a faixa cobre o topo dele.
  el: HTMLElement;
  // Pinta o estado. Devolve true se a faixa está à vista (a barra de teclas escurece junto).
  show(s: LinkState): boolean;
  // O foco está (ou não) dentro do terminal desta faixa. Quem anuncia é a regra de reconnect.bannerSpeaks: sem
  // anunciar a faixa segue à vista, só sai do role=status.
  setFocused(focused: boolean): void;
}

// Quanto tempo o "Conectado de novo." fica na região viva antes de sair (só o leitor de tela o vê).
const RECOVERED_MS = 4000;

// place: "main" (terminal principal) ou "tile" (quadro do Mural). O papel da região sai de bannerSpeaks desde a
// criação: o principal começa (e fica) anunciando; o quadro começa calado, até ter o foco.
export function createLinkBanner(place: BannerPlace): LinkBannerView {
  const text = h("span", { cls: "link-banner-text" });
  // O número muda a cada tentativa (a cada poucos segundos): fora do que o leitor de tela anuncia, senão
  // ele leria de novo a cada queda. O texto e o aviso entram uma vez, quando a faixa aparece.
  const count = h("span", { cls: "link-banner-count", attrs: { "aria-hidden": "true" } });
  const note = h("span", { cls: "link-banner-note" });
  // O travessão só existe para o leitor de tela: sem ele "Reconectando…" emendaria em "o que você digitar".
  const sep = h("span", { cls: "sr-only", text: " — " });
  const box = h("div", { cls: "link-banner-box" }, h("span", { cls: "link-banner-lead" }, text, " ", count), sep, note);
  box.hidden = true;
  // Anúncio de que o socket voltou: só para o leitor de tela, na mesma região viva da faixa.
  const back = h("span", { cls: "sr-only" });
  // A região viva fica sempre no DOM e só o conteúdo some: elemento que sai e volta é um elemento novo
  // para o leitor de tela, e a mensagem pode não ser lida.
  const el = h("div", { cls: "link-banner" }, box, back);
  let shown: LinkBanner | null = null;
  let backTimer: ReturnType<typeof setTimeout> | null = null;

  function clearBack(): void {
    if (backTimer !== null) clearTimeout(backTimer);
    backTimer = null;
    back.textContent = "";
  }

  function speak(focused: boolean): void {
    if (bannerSpeaks(place, focused)) {
      if (el.getAttribute("role") !== "status") el.setAttribute("role", "status");
    } else if (el.hasAttribute("role")) {
      el.removeAttribute("role");
    }
  }
  speak(false);

  return {
    el,
    setFocused: speak,
    show(s) {
      const b = linkBanner(s);
      if (b === null) {
        if (shown === null) return false;
        const said = linkRecovered(shown, s);
        shown = null;
        box.hidden = true;
        text.textContent = count.textContent = note.textContent = "";
        if (said !== null) {
          clearBack();
          back.textContent = said;
          backTimer = setTimeout(clearBack, RECOVERED_MS);
        }
        return false;
      }
      if (shown === null) {
        clearBack();
        // Mostra primeiro e escreve depois: texto novo numa região viva já visível é o que o leitor anuncia.
        box.hidden = false;
      }
      if (shown === null || shown.text !== b.text) text.textContent = b.text;
      if (shown === null || shown.note !== b.note) note.textContent = b.note;
      count.textContent = b.count;
      shown = b;
      return true;
    },
  };
}
