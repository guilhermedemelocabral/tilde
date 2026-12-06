// Copiar e colar num terminal xterm (o principal e os quadros do Mural). As regras ficam em term-keys.ts
// (que tecla faz o quê) e clipboard.ts (ler o OSC 52, gravar); aqui só a ligação com o xterm e o aviso.
import type { Terminal } from "@xterm/xterm";
import { COPIED, COPY_FAILED, copyText, joinWrappedUrl, osc52Text, pageCopyEnv } from "./clipboard";
import { showToast } from "./toast";

function notify(ok: boolean): void {
  showToast(ok ? COPIED : COPY_FAILED, { ms: ok ? 1500 : 6000, alert: !ok });
}

// O tmux manda o que o arrasto copiou como OSC 52. Ele manda a todo cliente que mostra o painel (outro aparelho,
// o quadro da mesma tarefa no Mural): só copia o terminal que está com o foco, que é onde a pessoa arrastou.
// A URL que o programa quebrou em fileiras (a de login do claude e do agy) é gravada inteira (joinWrappedUrl).
// root é o elemento onde o xterm foi (ou vai ser) aberto.
export function wireTermCopy(term: Terminal, root: HTMLElement): void {
  term.parser.registerOscHandler(52, (data) => {
    const text = osc52Text(data);
    if (text !== null && term.textarea !== undefined && document.activeElement === term.textarea) {
      void copyText(joinWrappedUrl(text, term.cols), pageCopyEnv()).then(notify);
    }
    return true;
  });
  // Shift+arrasto e Ctrl+C: o xterm grava a seleção dele no evento copy, fileira por fileira. O evento sobe do
  // .xterm até root, então este gancho roda depois e regrava a URL inteira.
  root.addEventListener("copy", (e) => {
    if (e.clipboardData === null || !term.hasSelection()) return;
    const text = term.getSelection();
    const joined = joinWrappedUrl(text, term.cols);
    if (joined !== text) e.clipboardData.setData("text/plain", joined);
  });
}

// Ctrl+C com seleção do xterm: o navegador já copiou (evento copy, tratado pelo xterm); falta tirar a seleção,
// para o próximo Ctrl+C voltar a ser ^C, e avisar.
export function afterKeyCopy(term: Terminal): void {
  setTimeout(() => term.clearSelection(), 0);
  notify(true);
}
