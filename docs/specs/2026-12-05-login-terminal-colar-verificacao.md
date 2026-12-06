# Tilde: login nos agentes, terminal e copiar e colar — verificação

**Data:** 2026-12-05 · **Branch:** `maestri/login-terminal-colar` · **Base:** `5d51a9e`.

Fecha a rodada que mediu e consertou três áreas: entrar e sair da conta dos agentes (claude, agy, codex, grok),
o terminal (digitar, rolar, tamanho, reconexão, rastro de mouse e de toque) e copiar e colar. Cada número abaixo
foi medido na hora, no commit indicado. Os roteiros e as saídas ficam fora do git, na pasta de trabalho da rodada
(`.maestri/handoffs/login-terminal-colar/evidencia/`, pastas `f1`, `f2` e `r2`); este documento guarda o que
precisa sobreviver a ela: a matriz final, os valores medidos que viraram constante, o que ficou sem medir e como
desfazer as teclas do tmux numa máquina.

## 1. Como foi medido

- **Motor:** um motor local isolado em `127.0.0.1:47690`, com o registro remoto em `.local/state/pier-dev` (nunca
  o registro de verdade) e uma máquina de teste só. Cada medida criou a tarefa pela API e a encerrou no fim.
- **Navegador:** Chromium headless do Playwright, um contexto por perfil.
- **Perfis:** P1 = PC em http (contexto não seguro), mouse e teclado, 1280×800. P2 = PC em contexto seguro.
  P3 = toque, 412×915, http. "p2t" = P3 em contexto seguro (a tecla Colar lê a área de transferência sozinha).
  P4 = o APK de debug no emulador `pier_api34` (Android 14, Gboard, WebView 113), com toque de verdade por `adb` e a
  ponte `TildeNative` de verdade; a WebView é apontada para o motor de teste.
- **Agentes:** as telas de login de verdade, sempre em diretório de configuração isolado (`CLAUDE_CONFIG_DIR`,
  `CODEX_HOME`, `HOME` do agy e do grok em `/tmp/x/…`). Nenhuma conta de verdade foi usada: o que depende de
  completar o login (o código aceito, a volta do navegador com conta) está na seção 5.
- **Bytes:** o programa da tarefa é um leitor que grava em hexadecimal cada leitura do terminal. "0 byte indevido"
  quer dizer que o leitor não leu nada além do que a pessoa digitou ou colou.
- **tmux sem motor:** as opções e teclas do tmux foram executadas também num servidor isolado
  (`tmux -L tilde-qa -f /dev/null`), com a cadeia de comandos tirada do código (`NewSessionCmd`). Para a tecla
  entrar como entra de um terminal, o servidor isolado tem duas sessões: a da tarefa e outra que roda um cliente
  tmux anexado à primeira; o que se manda ao painel da segunda vira bytes no terminal desse cliente, e o tmux os
  lê como teclas, mouse e colagem (passa pelas tabelas `root` e `copy-mode`, inclusive pelo atalho `Any`, que
  `send-keys` direto no painel não aciona).
- **Versões do tmux:** 3.4 e 3.5a. As duas versões das máquinas do dono em 05/12/2026.

## 2. Suítes no fim

```
npm --prefix ui test            Test Files 49 passed (49) · Tests 1005 passed (1005)
npm --prefix ui run typecheck   (sem saída)
go test ./... -count=1          15 pacotes ok, 2 sem teste
```

Base da rodada: 975 testes na tela.

## 3. Matriz final

"OK" = medido no HEAD ou no commit do conserto, sem mudança depois que toque no caminho. "n.m." = não medido.

### 3.1 Entrar e sair da conta

| Célula | Perfis | Resultado |
|---|---|---|
| L1 copiar o endereço de login: arrasto, Shift+arrasto e Ctrl+C | P1, P2 | OK em claude, agy, codex e grok; a URL quebrada em fileiras sai inteira. |
| L1 tecla de copiar do próprio programa | P1 | OK em claude e codex: a tecla `c` da tela de login põe o endereço na área de transferência, com `set-clipboard` no padrão (o claude escreve "Copied to tmux buffer"; ver a seção 4.1). No grok, o "Click to copy sign-in URL" responde "copied!" e a área de transferência não muda, com `external` e com `on`: o grok 1.0.83 manda o texto por passagem direta do tmux, que segue desligada (`allow-passthrough off`). Os caminhos da linha de cima e o painel Copiar entregam o endereço. |
| L1 painel Copiar | P3, p2t, P4 | OK, 2 toques. No P4, com o teclado aberto e o agy paginando a tela, o painel entrega a URL inteira (704 caracteres) de 0,30 a 0,47 s depois de abrir. |
| L2 abrir o endereço | P1, P2, P3, p2t, P4 | OK. No toque, Copiar e Abrir em 2 toques, inclusive logo depois de um aviso "Copiado.". |
| L3 colar o código no campo do agente | P1, P2, P3, p2t, P4 | OK em claude (campo mascarado) e agy. P3: 4 toques pela caixa de colar; p2t e P4: 1 toque. |
| L4 link de login que volta para a máquina da tarefa | P1, P3 | OK: o aviso aparece no painel Copiar, na dica do link e por 8 s no Ctrl+clique, com o texto de cada programa (seção 4.6). No codex, o caminho com código foi medido até a tela do código. No grok, um endereço colado no campo "Paste the URL here" chega inteiro e o programa o lê. |
| L5 voltar do navegador para a tarefa | P1, P2, P3, p2t, P4 | OK; 0 byte indevido (antes, uma resposta atrasada do terminal virava 18 bytes no campo do agente). |
| O1 sair da conta | máquina de teste | OK em claude (`claude auth logout`) e codex (`codex logout`), em diretório isolado. grok e agy: n.m. (seção 5). |

### 3.2 Terminal

| Célula | Perfis | Resultado |
|---|---|---|
| T1 digitação | P1, P2 | OK: ASCII, ç ã é, tecla morta, til sozinho, teclas de controle. |
| T1 digitação | P3, p2t | OK: ASCII, composição, acento, correção. |
| T1 Enter do teclado virtual (Gboard) | P4 | OK: 7 de 7 casos mandam só o Enter (antes saía `ok\n` ou `ok \r` seguido de um apagar). Num quadro do Mural, com a tela em 884 px de largura: 5 de 5. |
| T2 barra de teclas | P3, p2t, P4 | OK: 17 teclas e combinações; Ctrl e Alt armados. |
| T3 rolar o histórico e digitar | todos | OK: a roda e o dedo rolam; o que se digita com o histórico rolado sai da rolagem e chega ao programa. |
| T3 Ctrl e Alt com o histórico rolado | P1, P3, p2t | OK: Ctrl+R, Ctrl+S, Ctrl+W, Ctrl+A, Ctrl+E, Alt+B, Alt+F e Alt+1 chegam com os mesmos bytes de fora da rolagem; nenhuma abre pergunta do tmux. No servidor isolado, 66 teclas (as 51 trocadas e 15 fora da tabela), no 3.4 e no 3.5a. |
| T3 roda em programa de tela cheia que não pediu mouse | P1, P2 | OK: a roda não faz nada ali (antes prendia o programa num modo de rolagem vazio e a tecla seguinte sumia). |
| T4 tamanho | todos | OK: colunas e linhas iguais às do painel do tmux em todos os tamanhos, em pé e deitado. |
| T5 reconexão | todos | OK. |
| T6 seleção em programa que pede mouse | P1, P2 | OK: Shift+arrasto seleciona, Ctrl+C copia, 0 byte no programa. |
| T7 rastro de mouse no shell | P1, P2 | OK: 0 byte indevido em mexer, clicar, dois cliques, arrastar, roda, botão do meio e botão direito (antes, o botão do meio colava 8 bytes). |
| T7 rastro de toque no shell | P3, P4 | OK: toque, toque longo, arrasto nos 3 sentidos, dois dedos, Ctrl armado e toque: 0 byte. |
| T7 dentro dos agentes | P1, P3, P4 | OK em claude, agy, codex e grok: nenhum gesto deixou texto no programa. P2: só claude. |
| T7 troca de aba e Mural | P1 | OK: 0 byte na aba que não pediu mouse e nos quadros do Mural. |

### 3.3 Copiar e colar

| Célula | Perfis | Resultado |
|---|---|---|
| C1 arrasto copia | P1, P2 | OK. |
| C2 Shift+arrasto e Ctrl+C | P1, P2 | OK. |
| C3 Ctrl+V de 200 KB | P1, P2 | OK: sha256 igual (antes perdia os caracteres que caíam em 32 768 e 65 536 bytes). |
| C4 botão direito | P1, P2 | OK: nada do tmux por cima do terminal; o menu do navegador continua. |
| C5 painel Copiar | P3, p2t, P4 | OK: link, Copiar tudo e trecho. |
| C6 tecla Colar | P4, p2t, P3 | OK: 1 toque (ponte), 1 toque, 4 toques (caixa de colar). |
| C7 OSC 52 gravado direto pelo programa | P1 | Não atendida, por decisão de segurança (seção 4.1): o tmux descarta o OSC 52 que o programa escreve. |
| C8 quadro do Mural | P1 | OK: colar com Ctrl+V no quadro em foco; copiar ampliando o quadro. |
| C9 colar imagem | P1, P2, P3 | OK: o arquivo chega à máquina e o caminho é colado. |
| Colar com o histórico rolado | P1, P3, p2t, P4 | OK: Ctrl+V e a tecla Colar entregam o texto inteiro e saem da rolagem (antes, 0 de 331 bytes, e a tela seguia rolada). |

## 4. Valores medidos que viraram constante

### 4.1 `set-clipboard` fica no padrão do tmux (`motor/internal/tmux/tmux.go`)

O motor não mexe em `set-clipboard` (padrão: `external`). Medido num servidor isolado, tmux 3.4:

| `set-clipboard` | Programa pergunta `ESC ] 52 ; c ; ? BEL` | Programa grava por OSC 52 |
|---|---|---|
| `on` | recebe em base64 o trecho automático mais recente do servidor (o de um arrasto, de qualquer tarefa da máquina); um trecho nomeado não é devolvido | vira trecho do servidor, e a pergunta seguinte o devolve |
| `external` | não recebe nada (0 byte) | descartado |

No 3.4 a mesma opção governa gravar e ler. Por isso o OSC 52 gravado direto pelo programa (C7) fica sem atender:
ligá-lo abre a leitura do último trecho copiado para qualquer programa de qualquer tarefa, inclusive o que roda do
outro lado de um `ssh` ou dentro de um contêiner.

Com `external`, o caminho que funciona para um programa copiar é o comando do próprio tmux: medido no mesmo
servidor isolado, `tmux load-buffer -w -` manda o texto para a área de transferência do terminal de fora e cria um
trecho no servidor; o `printf` de OSC 52 direto não manda nada e não cria trecho. A tecla `c` da tela de login do
claude e a do codex copiam o endereço com `external` (linha L1 da seção 3.1); o caminho que o codex usa por dentro
não foi medido. Esse caminho pede que o programa alcance o socket do tmux da tarefa, um arquivo local da máquina.

### 4.2 Teclas e mouse no servidor tmux das tarefas (`serverOpts`, mesmo arquivo)

- **Botão do meio e botão direito** (`MouseDown2Pane`, `MouseDown3Pane`, `M-MouseDown3Pane`): só passam o clique ao
  programa que pediu mouse. O padrão do tmux cola o último trecho no programa (meio) e abre um menu com Kill e
  Respawn (direito).
- **Roda** (`WheelUpPane`): não entra na rolagem quando o programa está em tela cheia sem pedir mouse.
- **`mode-keys emacs`**: fixa a tabela `copy-mode`; sem isso o tmux usa `copy-mode-vi` quando `EDITOR` ou `VISUAL`
  tem "vi".
- **51 teclas da tabela `copy-mode`** saem da rolagem e mandam a tecla ao programa (`scrollLeaveKeys`): as 15
  letras e sinais e as 36 com Ctrl e Alt. A lista é a tabela padrão inteira (72 atalhos, os mesmos no 3.4 e no
  3.5a, guardados em `motor/internal/tmux/testdata/`) menos as que seguem com o tmux: Ctrl+C e Esc (saem da
  rolagem), as setas com ou sem Ctrl e Alt, PageUp, PageDown, Home, End e o mouse.
- **`Any`** na tabela `copy-mode`: pega a tecla que não tem atalho próprio. Evento de mouse sem atalho (soltar o
  botão) não tira a rolagem.

A cadeia inteira roda sem erro no 3.4 e no 3.5a, e a tarefa nasce. Pelo `CHANGES` do tmux (lido na revisão da
rodada, não executado), `send-keys` sem argumento repassa a tecla do atalho desde o 3.3; abaixo disso a tecla
digitada com o histórico rolado some.

### 4.3 Entrada do terminal no motor (`motor/internal/api`)

- `inputChunk` = 16 KiB, cortados entre caracteres. O SSH manda cada escrita em pacotes de até 32 KiB; numa
  colagem de 241 800 bytes sumiam os acentos que caíam em 32 768 e 65 536.
- `replyWindow` = 3 s: a resposta da tela a uma consulta do tmux só segue dentro desse prazo. Medido: a tela
  responde cerca de 1,2 s depois de o soquete abrir; o tmux aceita a resposta até 4,5 s e a entrega como texto ao
  programa a partir de 5,5 s.

### 4.4 Tela (`ui/src`)

- `ime-enter.ts`: prazos de 50, 100 e 250 ms para reconhecer o Enter do teclado virtual, cada um com a medida no
  comentário.
- `copy-refresh.ts`: `REDRAW_WINDOW_MS` = 2000. O painel Copiar relê a tela por 2 s depois de o terminal mudar de
  tamanho com o painel aberto (medido no emulador: a tela muda de 137 a 186 ms depois de o painel abrir e o
  redesenho termina até 326 ms depois).
- `term-links.ts`: `LOGIN_RETURN_HINT_MS` = 8000, o tempo do aviso do link local na tela.
- `styles.css`: o aviso do pé da tela deixa o toque passar (`pointer-events: none`); só o botão dele recebe
  toque. Na WebView do emulador, com a tela em 884 px de largura, `matchMedia("(pointer: coarse)")` devolveu
  `false`: limitar essa regra a `pointer: coarse` deixaria esse caso de fora.

### 4.5 Colar com o histórico rolado (`ui/src/paste-scroll.ts`)

A tela manda `ESC[I` (aviso de foco) antes de cada colagem marcada (`ESC[200~ … ESC[201~`). O tmux descarta a
colagem marcada enquanto o painel está na rolagem, e o marcador não é uma tecla que se possa trocar
(`unknown key: PasteStart`, 3.4 e 3.5a). `ESC[I` é lido como uma tecla sem atalho: na rolagem cai no `Any` e sai
dela; fora da rolagem o tmux não o repassa. Medido no 3.4 e no 3.5a, com `focus-events off` (o padrão do tmux, e
o do servidor das tarefas), em 4 tipos de programa (simples; pediu colagem marcada; pediu colagem marcada e aviso
de foco; tela cheia com mouse e foco): com `ESC[I` antes, 434 de 434 bytes chegam com o histórico rolado, e fora
da rolagem o programa lê os mesmos bytes de antes.

O conserto tem três condições:

- **O atalho `Any` da seção 4.2.** Num servidor que ainda não recebeu as teclas, `ESC[I` não faz nada e a colagem
  com o histórico rolado segue descartada, como era.
- **`focus-events off`.** O estado `on` não foi medido. O roteiro da rodada ligou a opção com o cliente já
  anexado, e o tmux só pede o aviso de foco ao terminal quando o cliente anexa (`tty_update_features`, `tty.c:504`
  no 3.4; o manual, na opção `focus-events`: "Attached clients should be detached and attached again after
  changing this option"). Aquele bloco "on" percorreu o mesmo caminho do "off". O motor não liga a opção.
- **tmux até o 3.7c.** A partir do 3.8 o tmux deixa de tratar o aviso de foco como tecla: "Focus events are not
  keys and cannot be bound" (`server-client.c:1523-1525` na etiqueta 3.8; commit `013ada58c864`, de 28/08/2026,
  "Ignore focus events earlier to avoid them interfering with prefix", issue 5539; o 3.8 saiu em 09/09/2026).
  Conferido na fonte oficial (github.com/tmux/tmux) em 05/12/2026: a linha existe na etiqueta 3.8 e não existe
  nas etiquetas 3.4, 3.5a, 3.6, 3.6b e 3.7c. Lido, não executado: numa máquina com o 3.8, `ESC[I` não chega ao
  `Any`, e a colagem com o histórico rolado volta a não chegar.

### 4.6 Aviso do link de login local (`ui/src/screen-links.ts`)

O link é reconhecido pelo `redirect_uri` em `127.0.0.1`, `localhost` ou `[::1]`. O texto diz o que a tela de cada
programa oferece, medido em diretório de configuração isolado:

| Link | O que a tela do programa oferece | Texto do aviso |
|---|---|---|
| codex, "Sign in with ChatGPT" (`auth.openai.com`) | "On a remote or headless machine? Press esc and choose Sign in with Device Code." | Este link termina na máquina da tarefa. Em outro aparelho, escolha no programa a opção com código. |
| grok 1.0.83, `grok login --oauth` (`auth.x.ai`) | "Paste the URL here if it doesn't connect:" (não há opção com código nessa tela) | Este link termina na máquina da tarefa. Em outro aparelho, depois de entrar, cole no programa o endereço que ficar no navegador. |
| outro programa | não medido | Este link termina na máquina da tarefa. |

`grok login`, `grok login --device-auth` e o `grok` sozinho mostraram o caminho com código (`accounts.x.ai`), sem
link local, e ficam sem aviso.

## 5. O que ficou sem medir

- **Aparelho de verdade:** Galaxy Z Fold, teclado da Samsung, iPad e Safari. O P4 é o emulador com Gboard.
- **Login completo com conta:** nenhuma conta de verdade foi usada. Em especial, no grok o caminho "colar o
  endereço de volta" foi medido com um endereço de mentira (o campo o recebe inteiro e o programa responde "state
  mismatch"); a volta com uma conta de verdade não foi medida.
- **Sair da conta** no grok e no agy (sem conta não há de onde sair) e `/logout` digitado dentro dos agentes.
- **Procedimento de desfazer (seção 6):** a forma anterior (arquivos de nome fixo) foi ensaiada só no 3.4; a
  forma atual (pasta do `mktemp -d`, `set -eu`, a linha do `mode-keys vi`) não foi ensaiada num tmux.
- **tmux abaixo do 3.3 e do 3.6 em diante:** nenhuma máquina do dono tem; não foi executado. O que se sabe do
  3.6 em diante é leitura da fonte (seção 5.1).
- **Colar com o histórico rolado com `focus-events on`:** não medido (seção 4.5).
- **Outras codificações de mouse** (1005, 1015, X10), acentos por toque longo no Gboard, colar pelo menu do botão
  direito do navegador.
- **Ctrl e Alt com o histórico rolado no P2 e no P4:** medidos no P1, no P3, no p2t e no servidor isolado.
- **Tecla de copiar do claude e do codex e C7 no P2, com `set-clipboard` no padrão:** medidos só no P1. O caminho
  que a tecla do codex usa por dentro não foi medido.

Abertos, com medida: o aviso de cópia do Android cobre a metade esquerda da barra de teclas por 6,5 s depois de
uma cópia; no aplicativo, um toque em qualquer tecla da barra traz o teclado do celular de volta, e com ele aberto
(24 linhas) o agy pagina a tela de login e esconde o campo do código; um toque longo no claude, dentro do
aplicativo, move a tela do programa uma linha para cima sem deixar caractere.

### 5.1 Riscos com versões mais novas do tmux

Lido na fonte oficial (github.com/tmux/tmux, arquivo `key-bindings.c` e `server-client.c` de cada etiqueta) em
05/12/2026. Nada disto foi executado: nenhuma máquina do dono tem tmux acima do 3.5a.

- **A lista de 51 teclas é a fotografia do 3.4 e do 3.5a.** A tabela `copy-mode` de fábrica cresce:

  | Etiqueta | Atalhos de fábrica na tabela `copy-mode` | Teclas a mais em relação à anterior |
  |---|---|---|
  | 3.4, 3.5a | 72 | — |
  | 3.6, 3.6b | 74 | `C-l`, `M-l` |
  | 3.7c | 75 | `C-[` (sai da rolagem) |
  | 3.8 | 78 | `L`, `M-C-Up`, `M-C-Down` |

  Numa máquina com essas versões, com o histórico rolado, Ctrl+L e Alt+L (3.6 em diante) e o `L` maiúsculo (3.8)
  ficam com o tmux em vez de chegar ao programa. O teste `TestServerOptsEveryCopyModeKeyLeavesScroll` só lê as
  tabelas do 3.4 e do 3.5a: ao adotar uma versão nova, guardar a tabela dela em `motor/internal/tmux/testdata/`,
  e o teste acusa as teclas que faltam.
- **A colagem com o histórico rolado deixa de funcionar no 3.8** (seção 4.5): a colagem volta a não chegar, como
  antes do conserto. Para essa versão é preciso outro gatilho para sair da rolagem.

## 6. Procedimento para desfazer as teclas e opções do tmux numa máquina

As teclas e opções da seção 4.2 ficam na memória do servidor tmux das tarefas (`-L pier`). **Voltar o motor para
uma versão anterior não as desfaz**: elas valem até a última tarefa da máquina fechar (aí o servidor termina e
o próximo nasce de fábrica, com o que o motor em uso mandar). Para desfazer com tarefas abertas, na máquina,
salve o bloco abaixo num arquivo e rode com `sh <arquivo>`. O `set -eu` para no primeiro erro (colado direto no
terminal, um erro fecharia a sessão). As tabelas de fábrica ficam numa pasta privada, de nome sorteado
(`mktemp -d`), porque o passo 2 executa o que está nelas: um arquivo de nome fixo em `/tmp` poderia ter sido
criado antes por outra conta da máquina.

```sh
set -eu
d=$(mktemp -d)
trap 'tmux -L tilde-padrao kill-server 2>/dev/null || true; rm -rf "$d"' EXIT

# 1. As tabelas de fábrica desta versão do tmux, lidas de um servidor isolado.
tmux -L tilde-padrao -f /dev/null new-session -d -s x -c /tmp
tmux -L tilde-padrao list-keys -T copy-mode > "$d/copy-mode.conf"
tmux -L tilde-padrao list-keys -T root \
  | grep -E ' (MouseDown2Pane|MouseDown3Pane|M-MouseDown3Pane|WheelUpPane) ' > "$d/root.conf"
tmux -L tilde-padrao kill-server
test -s "$d/copy-mode.conf"
test -s "$d/root.conf"

# 2. No servidor das tarefas: tira o atalho Any, repõe as teclas de fábrica e solta as duas opções.
tmux -L pier unbind -T copy-mode Any
tmux -L pier source-file "$d/copy-mode.conf"
tmux -L pier source-file "$d/root.conf"
tmux -L pier set -gu mode-keys
if [ "$(tmux -L pier show -g -v status-keys)" = vi ]; then
  tmux -L pier set -g mode-keys vi
fi
tmux -L pier set -su set-clipboard

# 3. Conferir: as duas comparações não imprimem nada; set-clipboard volta a "external"; mode-keys igual a
#    status-keys.
tmux -L pier list-keys -T copy-mode | diff - "$d/copy-mode.conf"
tmux -L pier list-keys -T root \
  | grep -E ' (MouseDown2Pane|MouseDown3Pane|M-MouseDown3Pane|WheelUpPane) ' | diff - "$d/root.conf"
tmux -L pier show -s set-clipboard
tmux -L pier show -g mode-keys
tmux -L pier show -g status-keys
```

**`mode-keys`.** `set -gu mode-keys` não devolve o valor com que o servidor nasceu: devolve o padrão da tabela do
tmux, `emacs` (`options_remove_or_default`, `options.c`). Um servidor nasce com `vi` quando `VISUAL` ou `EDITOR`
de quem o subiu contém "vi" (`tmux.c:480-490` no 3.4, `:498-508` no 3.5a). Nesse mesmo ponto o tmux põe o mesmo
valor em `status-keys`, que o motor nunca toca: por isso o passo 2 lê `status-keys` e, se for `vi`, repõe
`mode-keys vi`. Com `vi` a rolagem usa a tabela `copy-mode-vi`, em que esta branch não mexe. O caso `vi` não foi
executado: é leitura da fonte.

Ensaios. A forma anterior deste procedimento (os mesmos comandos do tmux, com arquivos de nome fixo e sem a linha
do `mode-keys vi`) foi ensaiada em 05/12/2026 num servidor isolado, tmux 3.4, com a cadeia do motor aplicada e
`set-clipboard on` ligado à mão, e usada depois no servidor das tarefas da máquina de teste: a tabela `copy-mode`
ficou igual à de fábrica (72 atalhos), as 4 teclas de mouse da `root` também, `set-clipboard` voltou a `external`
e as tarefas abertas seguiram vivas. A forma atual não foi ensaiada num tmux: o bloco passou só por `sh -n` e por
uma execução com um `tmux` de mentira, que confere a ordem dos passos, o uso e a remoção da pasta do `mktemp`,
a parada no primeiro erro e os dois ramos do `mode-keys`.

`set -su set-clipboard` só importa numa máquina em que alguma versão com `set-clipboard on` tenha criado tarefa
(o commit `2cb2a40` desta branch, que não foi publicado): a opção fica ligada no servidor até esse passo.

Um motor que já tenha a branch volta a pôr as teclas na próxima tarefa criada na máquina: desfazer de vez pede
voltar o motor antes.
