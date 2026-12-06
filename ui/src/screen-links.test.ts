import { describe, expect, test } from "vitest";
import { findScreenLinks, linkLabel, linksOnRow, loginReturnHint, loginReturnsToTaskMachine, screenText, uniqueUrls } from "./screen-links";

// Desenha a URL como o programa: recuo em cada fileira e largura até (cols - pad).
function draw(url: string, cols: number, indent: number, pad = 0): string[] {
  const width = cols - indent - pad;
  const rows: string[] = [];
  for (let i = 0; i < url.length; i += width) rows.push(" ".repeat(indent) + url.slice(i, i + width));
  return rows;
}

const LOGIN_URL =
  "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=0000000000000-abcdefghijklmnopqrstuvwxyz012345" +
  ".apps.googleusercontent.com&code_challenge=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdEfG&code_challenge_method=S256" +
  "&prompt=consent&redirect_uri=https%3A%2F%2Fexample.test%2Foauth-callback&response_type=code" +
  "&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.email+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.profile" +
  "+openid&state=AbCdEfGhIjKlMnOpQrStUv";

describe("findScreenLinks: URL numa fileira só", () => {
  test("no meio de uma frase: posição do primeiro e do último caractere", () => {
    const links = findScreenLinks(["Abra https://example.com/pagina agora"], 80);
    expect(links).toEqual([{ url: "https://example.com/pagina", start: { row: 0, col: 5 }, end: { row: 0, col: 30 } }]);
  });

  test("pontuação da frase no fim não faz parte do endereço", () => {
    expect(findScreenLinks(["Veja https://example.com/a, e depois https://example.com/b."], 80).map((l) => l.url)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
  });

  test("entre parênteses: o que fecha fica de fora; parêntese do próprio endereço fica", () => {
    expect(findScreenLinks(["(https://example.com/a)"], 80)[0].url).toBe("https://example.com/a");
    expect(findScreenLinks(["https://pt.wikipedia.org/wiki/Mercurio_(planeta)"], 80)[0].url).toBe("https://pt.wikipedia.org/wiki/Mercurio_(planeta)");
  });

  test("um endereço por linha: cada um é um link", () => {
    const links = findScreenLinks(["https://example.com/a1", "https://example.com/a2"], 22);
    expect(links.map((l) => [l.url, l.start.row, l.end.row])).toEqual([
      ["https://example.com/a1", 0, 0],
      ["https://example.com/a2", 1, 1],
    ]);
  });

  test("sem endereço na tela: lista vazia", () => {
    expect(findScreenLinks(["git status", "", "nada aqui"], 80)).toEqual([]);
  });
});

describe("findScreenLinks: URL que o programa quebrou em fileiras", () => {
  // A tela de login do claude 2.1.325 (medida em 21/11): URL sem recuo até a última coluna, fileira vazia antes e
  // depois, e o campo do código com recuo de 1.
  test("tela de login do claude: um link só, com a URL inteira", () => {
    const url = draw(LOGIN_URL, 106, 0);
    const screen = ["Welcome to Claude Code", "", " Browser didn't open? Use the url below to sign in (c to copy)", "", ...url, "", "", " Paste code here if prompted >"];
    const links = findScreenLinks(screen, 106);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe(LOGIN_URL);
    expect(links[0].start).toEqual({ row: 4, col: 0 });
    expect(links[0].end).toEqual({ row: 4 + url.length - 1, col: url[url.length - 1].length - 1 });
  });

  // A do agy 1.5.13: recuo de 1 em cada fileira, largura até a penúltima coluna, entre dois fios.
  test("tela de login do agy: recuo de 1 e fios em volta", () => {
    const url = draw(LOGIN_URL, 106, 1, 1);
    const rule = " " + "─".repeat(104);
    const screen = [" Open the URL below in your browser:", rule, ...url, rule, "", " After authenticating, copy the code displayed in the browser and paste it below:"];
    const links = findScreenLinks(screen, 106);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe(LOGIN_URL);
    expect(links[0].start).toEqual({ row: 2, col: 1 });
    expect(links[0].end.row).toBe(2 + url.length - 1);
  });

  test("tela estreita (47 colunas): a URL ocupa muitas fileiras", () => {
    const links = findScreenLinks(draw(LOGIN_URL, 47, 0), 47);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe(LOGIN_URL);
  });

  test("endereço curto seguido de outra linha: não emenda (a fileira não chegou à borda)", () => {
    expect(findScreenLinks(["https://example.com/pagina", "feito"], 106)[0].url).toBe("https://example.com/pagina");
  });

  test("fileira cheia seguida de texto com mais recuo: o texto não é continuação", () => {
    const full = `https://example.com/${"a".repeat(86)}`;
    expect(full.length).toBe(106);
    expect(findScreenLinks([full, " Paste code here if prompted >"], 106)[0].url).toBe(full);
  });

  test("fileira cheia seguida de outro endereço: são dois links", () => {
    const full = `https://example.com/${"a".repeat(86)}`;
    expect(findScreenLinks([full, "https://example.com/outro"], 106).map((l) => l.url)).toEqual([full, "https://example.com/outro"]);
  });

  test("continuação com texto depois dela na mesma fileira: o endereço acaba no espaço", () => {
    const first = `Veja https://example.com/${"a".repeat(81)}`;
    expect(first.length).toBe(106);
    const links = findScreenLinks([first, "bbb/fim e segue o texto"], 106);
    expect(links[0].url).toBe(`https://example.com/${"a".repeat(81)}bbb/fim`);
    expect(links[0].end).toEqual({ row: 1, col: 6 });
  });

  // Texto corrido que o agente quebrou entre palavras: o endereço é a última palavra da fileira e a de baixo
  // começa com uma palavra comum. A fileira fica perto da borda porque a palavra seguinte não coube.
  test("endereço no fim de uma fileira de texto corrido: a palavra da fileira de baixo não gruda", () => {
    const row = "  Veja a documentacao em https://docs.example.com/en/docs/claude-code/overview";
    for (const cols of [row.length, row.length + 1]) {
      expect(findScreenLinks([row, "  para mais detalhes e exemplos."], cols)[0].url).toBe("https://docs.example.com/en/docs/claude-code/overview");
    }
  });

  test("endereço no fim de uma frase seguido de outra frase, de um item de lista ou de uma palavra só", () => {
    const row = "Relatorio em https://example.com/relatorios/2026-11-21.";
    for (const below of ["Proximo passo: revisar", "- item da lista", "feito"]) {
      expect(findScreenLinks([row, below], row.length)[0].url).toBe("https://example.com/relatorios/2026-11-21");
    }
  });

  test("fileira que para a mais de uma coluna da borda não continua na de baixo", () => {
    const first = `https://example.com/${"a".repeat(84)}`;
    expect(first.length).toBe(104);
    expect(findScreenLinks([first, "bbb/fim"], 106)[0].url).toBe(first);
    expect(findScreenLinks([first, "bbb/fim"], 105)[0].url).toBe(`${first}bbb/fim`);
  });

  test("duas fileiras, a URL sozinha na primeira: o resto na de baixo vale mesmo sem / ? & = % #", () => {
    const url = `https://example.com/?state=${"A".repeat(120)}`;
    const rows = draw(url, 106, 1, 1);
    expect(rows).toHaveLength(2);
    expect(/[/?&=%#]/.test(rows[1])).toBe(false);
    expect(findScreenLinks([" Abra no navegador:", ...rows, "", " codigo:"], 106)[0].url).toBe(url);
  });

  test("endereço dentro de uma fileira de continuação não vira um segundo link", () => {
    const url = `https://example.com/login?${"a".repeat(74)}&next=https://b.example/cb&x=1`;
    const rows = draw(url, 100, 0);
    expect(rows).toHaveLength(2);
    expect(rows[1].includes("https://b.example/cb")).toBe(true);
    expect(findScreenLinks(rows, 100).map((l) => l.url)).toEqual([url]);
  });

  test("pontuação que sobrou sozinha na última fileira volta o fim para a fileira de cima", () => {
    const first = `(https://example.com/${"a".repeat(85)}`;
    expect(first.length).toBe(106);
    const links = findScreenLinks([first, ")."], 106);
    expect(links[0].url).toBe(`https://example.com/${"a".repeat(85)}`);
    expect(links[0].end).toEqual({ row: 0, col: 105 });
  });
});

describe("linksOnRow: os links que passam por uma fileira (o que o mouse aponta)", () => {
  const links = findScreenLinks(["Veja https://example.com/a", ...draw(LOGIN_URL, 106, 0), "fim"], 106);

  test("fileira do meio de uma URL quebrada devolve a URL inteira", () => {
    expect(linksOnRow(links, 3).map((l) => l.url)).toEqual([LOGIN_URL]);
  });

  test("fileira com outro link e fileira sem link", () => {
    expect(linksOnRow(links, 0).map((l) => l.url)).toEqual(["https://example.com/a"]);
    expect(linksOnRow(links, links[1].end.row + 1)).toEqual([]);
  });
});

describe("uniqueUrls: a lista de links do painel Copiar", () => {
  test("o mesmo endereço duas vezes na tela aparece uma vez, na ordem da tela", () => {
    const links = findScreenLinks(["https://b.example/x e https://a.example/y", "de novo https://b.example/x"], 80);
    expect(uniqueUrls(links)).toEqual(["https://b.example/x", "https://a.example/y"]);
  });
});

describe("screenText: o texto da tela para selecionar e copiar", () => {
  test("espaço à direita e fileiras vazias do fim saem; as vazias do meio ficam", () => {
    expect(screenText(["$ ls   ", "", "a.txt  b.txt", "", "   ", ""])).toBe("$ ls\n\na.txt  b.txt");
  });

  test("tela vazia dá texto vazio", () => {
    expect(screenText(["", "  "])).toBe("");
  });
});

describe("linkLabel: o endereço resumido para uma linha de lista", () => {
  test("endereço curto fica inteiro", () => {
    expect(linkLabel("https://example.com/a", 40)).toBe("example.com/a");
  });

  test("endereço longo: o site e o começo do caminho, com reticências", () => {
    const label = linkLabel(LOGIN_URL, 40);
    expect(label.length).toBe(40);
    expect(label.startsWith("accounts.google.com/o/oauth2/auth")).toBe(true);
    expect(label.endsWith("…")).toBe(true);
  });

  // O endereço vem do texto da tela, que qualquer programa escreve: o site de verdade tem de estar à vista
  // antes de se tocar em Abrir, por mais comprido que seja.
  test("o site aparece inteiro, mesmo passando do limite: só o caminho é cortado", () => {
    const fake = "https://accounts.google.com.signin.oauth2.authorize.session.evil.example/caminho/longo/de/verdade";
    const label = linkLabel(fake, 40);
    expect(label.startsWith("accounts.google.com.signin.oauth2.authorize.session.evil.example")).toBe(true);
    expect(label.endsWith("…")).toBe(true);
  });

  test("usuário@ antes do site não esconde o site", () => {
    const label = linkLabel("https://accounts.google.com-signin-oauth2-authorize-session-000000@evil.example/x", 40);
    expect(label.startsWith("evil.example")).toBe(true);
  });
});

// Medido em 05/12/2026 nas telas de login em diretório isolado: o codex (Sign in with ChatGPT) e o grok
// (login --oauth) mostram um link que devolve o login para 127.0.0.1 da máquina da tarefa. Aberto em outro
// aparelho, a volta não acha ninguém. O aviso diz isso e o que a tela de cada programa oferece: no codex, a opção
// com código ("Press esc and choose Sign in with Device Code"); no grok, colar o endereço de volta ("Paste the URL
// here if it doesn't connect"), porque essa tela não tem opção com código.
describe("loginReturnHint", () => {
  const CODEX =
    "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_X&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=AZ";
  const GROK_OAUTH =
    "https://auth.x.ai/oauth2/authorize?response_type=code&client_id=b1&redirect_uri=http%3A%2F%2F127.0.0.1%3A39221%2Fcallback&scope=openid";

  test("link que volta para 127.0.0.1, localhost ou ::1 é da máquina da tarefa", () => {
    expect(loginReturnsToTaskMachine(CODEX)).toBe(true);
    expect(loginReturnsToTaskMachine(GROK_OAUTH)).toBe(true);
    expect(loginReturnsToTaskMachine("https://a.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A8085%2Fcb")).toBe(true);
    expect(loginReturnsToTaskMachine("https://a.example/authorize?redirect_uri=http%3A%2F%2F%5B%3A%3A1%5D%3A8085%2Fcb")).toBe(true);
  });

  test("link com código, link que volta para um site e endereço comum ficam sem aviso", () => {
    for (const url of [
      "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback",
      "https://auth.openai.com/codex/device",
      "https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH",
      "https://example.com/?q=127.0.0.1",
      "https://example.com/?redirect_uri=127.0.0.1",
      "http://127.0.0.1:3000/",
      "isto não é endereço",
    ]) {
      expect(loginReturnsToTaskMachine(url)).toBe(false);
      expect(loginReturnHint(url)).toBeNull();
    }
  });

  test("codex: o aviso aponta a opção com código, que a tela dele oferece", () => {
    expect(loginReturnHint(CODEX)).toBe("Este link termina na máquina da tarefa. Em outro aparelho, escolha no programa a opção com código.");
  });

  test("grok: o aviso aponta colar o endereço de volta, que é o que a tela dele oferece", () => {
    expect(loginReturnHint(GROK_OAUTH)).toBe(
      "Este link termina na máquina da tarefa. Em outro aparelho, depois de entrar, cole no programa o endereço que ficar no navegador.",
    );
    expect(loginReturnHint(GROK_OAUTH)).not.toContain("código");
  });

  test("outro programa: só o fato, sem instrução que ninguém mediu", () => {
    expect(loginReturnHint("https://a.example/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A8085%2Fcb")).toBe("Este link termina na máquina da tarefa.");
  });

  test("host com nome de propriedade de objeto (constructor, toString, __proto__): só o fato", () => {
    for (const host of ["constructor", "tostring", "toString", "__proto__", "hasownproperty", "valueof"]) {
      expect(loginReturnHint(`http://${host}/?redirect_uri=http://127.0.0.1:1/`)).toBe("Este link termina na máquina da tarefa.");
    }
  });
});
