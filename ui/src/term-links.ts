// Links no terminal (o principal e os quadros do Mural): passar o mouse sublinha o endereço e Ctrl+clique (⌘ no
// Mac) abre no navegador. O clique simples segue sendo do programa (o tmux fica com o mouse). As regras ficam em
// screen-links.ts, que também acha a URL que o programa quebrou em várias fileiras.
import type { ILink, Terminal } from "@xterm/xterm";
import { openExternal, pageOpenEnv } from "./device";
import { findScreenLinks, linksOnRow, loginReturnHint } from "./screen-links";
import { showToast } from "./toast";

export const LINK_HINT = "Ctrl+clique abre o link";
// O aviso do link de login que volta para a máquina da tarefa fica na tela o tempo de ler duas frases.
export const LOGIN_RETURN_HINT_MS = 8000;

// O texto que aparece com o mouse em cima do link: como abrir e, no link de login que volta para a máquina da
// tarefa, o aviso (screen-links.ts).
export function linkTitle(url: string): string {
  const hint = loginReturnHint(url);
  return hint !== null ? `${LINK_HINT}. ${hint}` : LINK_HINT;
}

export function wireTermLinks(term: Terminal): void {
  term.registerLinkProvider({
    // y: a linha do buffer (a 1 é a primeira) sob o mouse. Olha uma tela para cima e uma para baixo: é o que
    // basta para pegar inteira uma URL de muitas fileiras.
    provideLinks(y, callback) {
      const buf = term.buffer.active;
      const row = y - 1;
      const from = Math.max(0, row - term.rows);
      const to = Math.min(buf.length - 1, row + term.rows);
      const rows: string[] = [];
      for (let i = from; i <= to; i++) rows.push(buf.getLine(i)?.translateToString(true) ?? "");
      const hits = linksOnRow(findScreenLinks(rows, term.cols), row - from);
      if (hits.length === 0) {
        callback(undefined);
        return;
      }
      callback(
        hits.map(
          (l): ILink => ({
            text: l.url,
            range: {
              start: { x: l.start.col + 1, y: from + l.start.row + 1 },
              end: { x: l.end.col + 1, y: from + l.end.row + 1 },
            },
            activate: (e) => {
              if (!e.ctrlKey && !e.metaKey) return;
              openExternal(l.url, pageOpenEnv());
              const hint = loginReturnHint(l.url);
              if (hint !== null) showToast(hint, { ms: LOGIN_RETURN_HINT_MS });
            },
            hover: () => term.element?.setAttribute("title", linkTitle(l.url)),
            leave: () => term.element?.removeAttribute("title"),
          }),
        ),
      );
    },
  });
}
