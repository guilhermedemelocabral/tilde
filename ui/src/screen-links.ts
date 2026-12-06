// Endereços (http e https) no texto da tela do terminal, sem DOM. Serve ao Ctrl+clique (term-links.ts) e à lista
// de links do painel Copiar (copy-panel.ts).
//
// O programa pode desenhar uma URL comprida em várias fileiras (a de login do claude e do agy): para o terminal
// são linhas separadas. Uma fileira cheia até a borda da tela continua na de baixo quando esta começa, no mesmo
// recuo ou antes, com caracteres de endereço e não com outro endereço.
//
// Texto corrido também põe um endereço no fim de uma fileira quase cheia (a palavra seguinte não coube), e a
// palavra de baixo não é continuação. Por isso a de baixo só entra com um destes sinais: é uma fileira inteira de
// endereço até a borda; ou o pedaço tem um caractere que palavra comum não tem (URL_MARK); ou está sozinho na
// fileira e o endereço já vinha quebrado, ou começou sozinho na sua fileira (como nas telas de login).

// Folga, em colunas, entre o fim de uma fileira cheia e a borda da tela. É o medido em 21/11, sem margem: o
// claude 2.1.325 desenha a URL de login até a última coluna (0) e o agy 1.5.13 para uma antes (1). Cada coluna
// a mais de folga faz mais fileiras de texto corrido parecerem cheias.
export const WRAP_SLACK = 1;

// Começo de um endereço qualquer (esquema://): uma fileira que começa assim é outro endereço, não continuação.
export const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

// Caracteres que um endereço pode ter (RFC 3986: não reservados, reservados e o % das sequências).
const URL_CHARS = "A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%";
const URL_RE = new RegExp(`https?://[${URL_CHARS}]+`, "g");
const URL_HEAD = new RegExp(`^[${URL_CHARS}]+`);
// Pontuação de frase que encosta no fim do endereço.
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "'"]);
const SCHEME_ONLY = /^https?:\/\/$/;
// Caracteres que o resto de um endereço costuma ter e uma palavra do texto não.
const URL_MARK = /[/?&=%#]/;

export interface CellPos {
  row: number; // 0 é a primeira fileira de rows
  col: number; // 0 é a primeira coluna
}

export interface ScreenLink {
  url: string;
  start: CellPos; // primeiro caractere
  end: CellPos; // último caractere (inclusive)
}

interface Seg {
  row: number;
  col: number;
  len: number;
}

function count(s: string, ch: string): number {
  let n = 0;
  for (const c of s) if (c === ch) n++;
  return n;
}

// Fecha de parêntese ou colchete sem o par dentro do endereço: é da frase em volta.
function unbalancedClose(url: string): boolean {
  const last = url[url.length - 1];
  if (last === ")") return count(url, ")") > count(url, "(");
  if (last === "]") return count(url, "]") > count(url, "[");
  return false;
}

// rows: o texto de cada fileira da tela, de cima para baixo. cols: a largura da tela em colunas.
export function findScreenLinks(rows: string[], cols: number): ScreenLink[] {
  const text = rows.map((r) => r.trimEnd());
  const edge = cols - WRAP_SLACK;
  const out: ScreenLink[] = [];
  // Por fileira, os trechos que já são continuação de um endereço de cima: um "https://" dentro deles (o
  // ?next=https://… de um login) não é outro link.
  const taken: Array<Array<[number, number]>> = text.map(() => []);
  for (let r = 0; r < text.length; r++) {
    for (const m of text[r].matchAll(URL_RE)) {
      if (taken[r].some(([from, to]) => m.index >= from && m.index < to)) continue;
      let url = m[0];
      const segs: Seg[] = [{ row: r, col: m.index, len: url.length }];
      // O endereço começa a sua fileira (só o recuo antes dele), como nas telas de login.
      const alone = m.index === text[r].length - text[r].trimStart().length;
      // Enquanto o endereço vai até o fim de uma fileira cheia, a de baixo pode continuá-lo.
      let cur = r;
      let indent: number | null = null;
      for (;;) {
        const last = segs[segs.length - 1];
        const row = text[cur];
        if (last.col + last.len !== row.length || row.length < edge || cur + 1 >= text.length) break;
        const next = text[cur + 1];
        const lead = next.length - next.trimStart().length;
        const body = next.slice(lead);
        if (indent === null ? lead > m.index : lead !== indent) break;
        if (ANY_SCHEME.test(body)) break;
        const head = URL_HEAD.exec(body)?.[0] ?? "";
        if (head === "") break;
        // Fileira inteira de endereço até a borda: continua sem mais perguntas. Senão é o fim do endereço, e
        // precisa de um sinal de que não é uma palavra do texto (ver o começo do arquivo).
        const wholeRow = head.length === body.length;
        if (!(wholeRow && next.length >= edge)) {
          const marked = URL_MARK.test(head);
          if (wholeRow ? !(marked || segs.length > 1 || alone) : !marked) break;
        }
        indent = lead;
        url += head;
        cur++;
        segs.push({ row: cur, col: lead, len: head.length });
      }
      // Tira do fim a pontuação da frase e o fecha sem par; uma fileira que fica vazia sai da conta.
      while (url.length > 0 && (TRAILING.has(url[url.length - 1]) || unbalancedClose(url))) {
        url = url.slice(0, -1);
        const last = segs[segs.length - 1];
        last.len--;
        if (last.len === 0) segs.pop();
      }
      if (segs.length === 0 || SCHEME_ONLY.test(url)) continue;
      for (const seg of segs.slice(1)) taken[seg.row].push([seg.col, seg.col + seg.len]);
      const first = segs[0];
      const tail = segs[segs.length - 1];
      out.push({ url, start: { row: first.row, col: first.col }, end: { row: tail.row, col: tail.col + tail.len - 1 } });
    }
  }
  return out;
}

// Os links que passam pela fileira row (uma URL quebrada em fileiras passa por todas elas).
export function linksOnRow(links: ScreenLink[], row: number): ScreenLink[] {
  return links.filter((l) => l.start.row <= row && row <= l.end.row);
}

// Os endereços, na ordem da tela, cada um uma vez.
export function uniqueUrls(links: ScreenLink[]): string[] {
  return [...new Set(links.map((l) => l.url))];
}

// O texto da tela para selecionar e copiar: sem o espaço à direita de cada fileira e sem as fileiras vazias do fim.
export function screenText(rows: string[]): string {
  const text = rows.map((r) => r.trimEnd());
  while (text.length > 0 && text[text.length - 1] === "") text.pop();
  return text.join("\n");
}

// O endereço numa linha de lista: o site inteiro e o caminho até caber em max caracteres, com reticências. O
// site nunca é cortado, e o usuário@ de antes dele não aparece: o endereço vem do texto da tela, que qualquer
// programa escreve, e é pelo site que se decide abrir ou não.
export function linkLabel(url: string, max: number): string {
  let host = "";
  let rest: string;
  try {
    const u = new URL(url);
    host = u.host;
    rest = (u.pathname === "/" && u.search === "" && u.hash === "" ? "" : u.pathname) + u.search + u.hash;
  } catch {
    rest = url.replace(/^https?:\/\//, "");
  }
  const full = host + rest;
  if (full.length <= max) return full;
  return `${full.slice(0, Math.max(max - 1, host.length))}…`;
}

// O aviso do link de login que devolve a pessoa para a própria máquina da tarefa (redirect_uri em
// http://127.0.0.1:<porta>). Num navegador de outro aparelho essa volta não acha ninguém. O que fazer depende do
// que a tela de cada programa oferece, medido em 05/12/2026 em diretório de configuração isolado:
//   - codex, "Sign in with ChatGPT" (link em auth.openai.com): a tela diz "On a remote or headless machine? Press
//     esc and choose Sign in with Device Code".
//   - grok, "login --oauth" (link em auth.x.ai): a tela não tem opção com código; ela pede "Paste the URL here if
//     it doesn't connect", e o endereço colado ali é lido pelo programa (um de mentira volta "state mismatch").
//   - outro programa: o aviso diz só o fato, sem instrução que ninguém mediu.
const LOGIN_RETURN_FACT = "Este link termina na máquina da tarefa.";
// Map, e não objeto: o host vem da tela do programa, e num objeto "constructor" ou "__proto__" achariam uma
// propriedade herdada no lugar de um texto.
const LOGIN_RETURN_STEP = new Map<string, string>([
  ["auth.openai.com", "Em outro aparelho, escolha no programa a opção com código."],
  ["auth.x.ai", "Em outro aparelho, depois de entrar, cole no programa o endereço que ficar no navegador."],
]);

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

// true se o endereço é um pedido de login cuja volta (redirect_uri) aponta para a própria máquina.
export function loginReturnsToTaskMachine(url: string): boolean {
  try {
    const back = new URL(url).searchParams.get("redirect_uri");
    return back !== null && LOOPBACK_HOSTS.has(new URL(back).hostname);
  } catch {
    return false;
  }
}

// O aviso do link, ou null se ele não é um login que volta para a máquina da tarefa.
export function loginReturnHint(url: string): string | null {
  if (!loginReturnsToTaskMachine(url)) return null;
  const step = LOGIN_RETURN_STEP.get(new URL(url).hostname);
  return step === undefined ? LOGIN_RETURN_FACT : `${LOGIN_RETURN_FACT} ${step}`;
}
