# Pier — app de terminal para programar nos remotos

**Data:** 2026-11-01
**Status:** aguardando aprovação do dono
**Atualizado em 2026-11-02:** fluxo "abrir pasta" e "harness depois" (§7.3), aprovado
pelo dono ("É isso."). Ele substitui o "escolher o lançador ao criar a sessão".
**Substitui:** uma spec anterior (hub web na VPS + app Flutter).

Convenção deste documento:
- **[dono]**: decidido por ele na conversa de 2026-11-01.
- **[decisão minha]**: escolha do agente, que ele ainda pode derrubar.
- Sem marca: restrição verificada ou consequência direta das anteriores.

---

## 1. Intenção

Os aplicativos de terminal para celular são limitados e cobram por funções básicas. O dono quer
uma ferramenta **só dele** para **programar nos próprios servidores remotos**, dentro da tailnet
Tailscale, com uma interface **prática e rápida**. [dono]

"Programar" aqui significa abrir um terminal na raiz de um repositório remoto e
rodar ali um agente de código (`claude`, `agy` e outros), além de git e
ferramentas de terminal. Não existe editor visual pesado nem árvore de pastas
fixa na tela. [dono] Para escolher a pasta existe um navegador de pastas
remoto, como o "Open Folder" do Cursor (§7.3). [dono, 2026-11-02]

Referência de sensação: "uma interface parecida com o Cursor, só que em web". Na
prática isso virou um **navegador de sessões de terminal**: abas no topo, um
terminal por vez em tela cheia e um menu lateral retrátil com os workspaces e as
sessões deles. [dono]

**Duas versões do APK, do mesmo código** [dono]:
- **Genérica:** vazia, sem aliases, workspaces nem chaves. Qualquer pessoa instala e
  cadastra as próprias máquinas. Nada pessoal entra no APK.
- **Pessoal:** a mesma casca, com um seed do build (aliases, workspaces, lançadores
  e host keys do dono), aplicado uma vez na primeira execução (§8), e a chave
  SSH privada do Fold já cadastrada nas máquinas (§10). Nunca leva token ou senha.
  Decisão do dono em 2026-11-02: o APK pessoal é só dele, então embute a chave.

Dor concreta que precisa sumir: o Android mata apps em segundo plano porque
gerencia a RAM de forma agressiva. Ficar "grudado numa aba" para não perder a
sessão estraga a experiência. [dono]

## 2. Objetivos

1. **APK Android autônomo.** Roda sozinho, não depende da VPS nem de outra
   máquina, abre qualquer máquina da tailnet e usa **chave SSH própria**. O
   aparelho principal é um Galaxy Z Fold 4 (`celular` na tailnet).
   [dono]
2. **Versão web autônoma** servida pela VPS. Serve para o iPad e para
   emergências, e não depende do APK. [dono]
3. **A mesma interface nos dois.** [dono, a partir dos modelos v3/v4]
4. **Sessões que sobrevivem:** fechar a aba, perder a rede ou o Android matar o
   app não encerra a sessão. Ao reabrir, você volta para o mesmo ponto. [dono]
5. **Workspaces = pastas remotas.** Você abre uma pasta da máquina pelo navegador
   de pastas e ela fica cravada no menu. Cada sessão abre um terminal (shell) nessa
   pasta. Com o terminal aberto, você escolhe `claude`, `agy`, `grok` ou outro
   comando na barra de harness (§7.3). [dono, 2026-11-02]
6. **Editar arquivo quando precisar**, numa aba de editor. [dono]
7. **Ver de relance se cada agente está trabalhando ou parado**, com ícones
   fáceis de ver no menu e nas abas, inclusive um ícone que pisca ou pulsa
   enquanto trabalha. [dono]
8. **Ditado por voz ao vivo** (o texto aparece enquanto você fala). **Regra:
   primeiro o ditado do próprio CLI** (`claude`, `agy`, `grok`). A reserva é uma
   caixa de ditado do próprio Pier (§12). [dono]
9. **Testar no PC (e no emulador Android) antes de usar no celular**, em toda
   etapa. [dono]

## 3. Não-objetivos (fora da v1)

Multiusuário, contas, assinatura, sync em nuvem de terceiros, cofre de senhas,
Mosh, port forwarding, telnet/serial, shell local no celular, app nativo iOS (não
há Mac), árvore de pastas fixa na tela (o navegador de pastas de §7.3 só escolhe a
pasta de um workspace), upload/download e criar/renomear/apagar arquivos pela
interface. As duas últimas são [decisão minha]: o pedido mudou de "navegador de
arquivos" para "não me interessa ver as subpastas".

**Conversa por voz com o agente** (falar e ouvir a resposta, via voz realtime da
xAI) fica para depois da v1. O ponto de partida será um cliente de voz realtime escrito à parte, fora deste
repositório. [dono escolheu o ditado ("A")]

## 4. Anti-objetivos (fracasso mesmo funcionando)

- Exigir login em serviço externo ou qualquer pagamento.
- Perder a sessão quando a tela apaga ou o Android fecha o app.
- O teclado atrapalhar comandos (Ctrl, Esc, Tab e setas difíceis de alcançar).
- O APK depender da VPS, ou a web depender do APK.
- Copiar chave privada entre máquinas (regra do dono).
- Reusar código, ícones, nome ou layout proprietário de outro aplicativo.

## 5. Restrições e fatos verificados

Verificados em 2026-11-01 a partir do Windows:

| Host | Tailscale IP | Usuário | `tmux` | `claude` | `agy` | `git` |
|---|---|---|---|---|---|---|
| vps (servidor-exemplo) | 100.64.0.1 | root | 3.5a (instalado em 2026-11-01) | ✅ | ✅ | ✅ |
| mini | 100.64.0.3 | usuario | 3.4 | ✅ | ✅ | ✅ |
| ryzen | 100.64.0.2 | usuario | 3.4 | ✅ | ✅ | ✅ |
| proxy | 100.64.0.5 | root | ? | ? | ? | ? |

- **proxy:** `ssh` a partir do Windows falhou com `Host key verification
  failed.` Antes, no mesmo dia, funcionava. É um problema da malha SSH, fora deste
  projeto, e não se mexe em `known_hosts` sem o dono olhar.
- **tmux na vps:** não existia. Foi instalado com o OK do dono em
  2026-11-01 (Debian 13, pacote `tmux 3.5a-3`). As versões das máquinas
  diferem (3.4 e 3.5a), então qualquer opção do tmux que o motor usar precisa
  funcionar nas duas.
- **Tailnet compartilhada:** tem dispositivos de 4 contas diferentes. Estar na
  tailnet **não** é fronteira de confiança, então a web exige token.
- **Porta da web:** 7681 na VPS, livre em 2026-11-01. Conferir de novo no deploy.
- **A malha SSH existente não muda.** A única alteração permitida nas máquinas é
  acrescentar a linha da chave pública do app em `authorized_keys`, além de
  instalar tmux onde faltar.
- **Sem Mac:** não há build iOS. O iPad usa a versão web.
- **Máquina de desenvolvimento (Windows 11):** Go 1.22.4 (a VPS tem 1.27.0),
  Node 24.12.0, Android SDK em `%LOCALAPPDATA%\Android\Sdk` (platforms android-35
  e android-36.1, build-tools 36.1.0 e 37.0.0). **Não tem NDK.** `adb` existe em
  `platform-tools`, mas fora do PATH. Flutter não está instalado e não é usado.
- **CLIs de agente no ryzen (verificado em 2026-11-01):**

  | CLI | Versão | Retomar conversa | Ditado próprio | Exige |
  |---|---|---|---|---|
  | `claude` (Claude Code) | 2.1.309 | `-c`, `--continue` | `/voice`, depois segurar espaço para falar | SoX na máquina (o ryzen **não tem**) + login Claude.ai |
  | `agy` (Antigravity) | 1.4.12 | `-c`, `--continue` | `/voice` ou F5 | `parec` (`pulseaudio-utils`). Tem `agy mic-serve`, que serve o microfone de outra máquina via `PULSE_SERVER` (padrão `127.0.0.1:4713`) |
  | `grok` (Grok Build) | 1.0.70 | `-c`, `--continue` | `/voice` | **SuperGrok (pago)** ou chave de API da xAI |

  Os três gravam pelo microfone **da máquina onde rodam**, não pelo celular.
- **Versão do Android do Fold:** não verificada. Conferir com `adb` antes de
  escolher o `minSdk`.
- **Visual:** sóbrio e neutro. Nada de neon, brilho ou estética cyberpunk (regra
  global do dono).

## 6. Conceitos

| Termo | O que é |
|---|---|
| **Alias** | Nome curto para uma máquina: `ryzen` → `usuario@100.64.0.2:22`. Cadastrado colando `ssh://user@host:porta` e apertando Testar. |
| **Workspace** | Alias + pasta absoluta + nome (o último trecho do caminho). Em geral é a raiz de um repositório. Escolhido pelo navegador de pastas e cravado no menu (§7.3). |
| **Sessão** | Um terminal vivo no tmux da máquina do workspace, aberto na pasta do workspace. Nasce como shell; o harness vem depois. Vive no servidor, não no aparelho. |
| **Lançador** | Lista editável de comandos, configurada em ⚙. Padrão: `claude`, `agy`, `grok`, `shell`. Os itens com comando aparecem na barra de harness; os de comando vazio (shell) não. Cada item pode ter um **comando de retomada**, usado ao reabrir uma sessão arquivada ou interrompida: `claude --continue`, `agy --continue` e `grok --continue`, conferidos no `--help` (§5) [decisão minha]. Item sem retomada roda o comando normal. |
| **Harness** | O agente que você roda dentro do terminal já aberto (`claude`, `agy`, `grok`), escolhido na barra de harness. O nome dele vira o rótulo da sessão no registro da máquina, então todos os clientes veem igual. |
| **Aba** | Uma sessão (ou um arquivo no editor) aberta na tela. **Fechar a aba não encerra a sessão.** |

## 7. Interface

Modelos aprovados: `docs/specs/mockups/layout-v3.html` e
`docs/specs/mockups/layout-v4.html`. São fragmentos HTML do companion de
brainstorming e abrem direto no navegador, com algum estilo faltando.

### 7.1 Tela principal [dono]

- **Topo:** barra de abas como num navegador. `☰` à esquerda abre e recolhe o
  menu. `+` abre um terminal novo: escolhe entre as pastas cravadas e "Abrir
  outra pasta…" (§7.3).
- **Centro:** **um terminal por vez, na tela toda.** Não há divisão de tela, exceto na aba Mural da web em tela larga (§7.4).
  Em cima do terminal fica a **barra de harness** (§7.3).
- **Menu lateral retrátil:**
  - Cabeçalho "Workspaces", com `+` (abrir pasta: o navegador de pastas remoto,
    §7.3) e `⚙` (aliases, lançador, chave do app, exportar/importar).
  - Lista **todos** os workspaces, e embaixo de cada um **todas** as sessões não
    arquivadas, sempre visíveis. Workspace sem sessão mostra "sem sessões".
  - Tocar no nome do workspace abre um terminal nele (ou foca o que já está
    vivo). O `+` do workspace cria sempre um terminal novo (§7.3).
  - Cada sessão tem um `⋯` com **subir, descer e arquivar**.
  - Pé do menu: seção recolhida "Arquivadas (N)" e o botão **Encerrar sessão**,
    que vale para a sessão em tela.
- **Estado vazio:** o app pode abrir sem nenhuma sessão e nunca inicia uma
  sozinho. Mostra "Nenhuma sessão aberta" e explica como abrir uma pasta e um
  terminal.
- **Barra de teclas** acima do teclado virtual: `Esc` `Tab` `Ctrl` `Alt` `/` `~`
  `|` `-` `←` `↓` `↑` `→` `Home` `End` `PgUp` `PgDn`. `Ctrl` e `Alt` são
  sticky: um toque arma, a próxima tecla combina e desarma.
- Cada aba e cada sessão no menu mostram o **ícone de estado** da sessão (§9.1).
- **APK, importar e exportar:** ⚙ → Importar abre o **seletor de arquivos do
  Android** (`ACTION_GET_CONTENT`). **Exportar some no APK**, porque o download por
  `blob:` não funciona na WebView; exportar fica na web (§13).

### 7.2 [decisão minha]

- **Encerrar sessão** pede confirmação de um toque, porque mata o agente em
  execução.
- **Subir/descer** vale também para workspaces (no `⋯` do workspace).
- **Fold fechado (tela estreita):** o menu abre **por cima** do terminal. Com o
  Fold aberto ou em tela larga, o menu **empurra** o terminal.
- **Ao reabrir o app** (inclusive depois de o Android matá-lo), as abas que
  estavam abertas voltam e reconectam sozinhas.

### 7.3 Abrir pasta e harness depois [dono, 2026-11-02]

Nas palavras dele: "Não é pra abrir logo o seletor do harness. É pra abrir o
seletor de pasta, da mesma forma que abre num Cursor ou em outro local. Depois que
escolher a pasta, ela fica cravada ali do lado esquerdo. Aí seleciono a pasta, abre
o terminal e depois do terminal aberto que eu escolho o harness." Vale para o APK e
para a web: a tela é a mesma.

1. **Abrir pasta.** O `+` do cabeçalho Workspaces abre um navegador de pastas
   remoto, como o "Open Folder" do Cursor:
   - escolher a máquina (alias: vps, ryzen ou mini);
   - navegar pelas pastas, começando na home do usuário remoto (`~`);
   - tocar em "Abrir esta pasta".
2. **Fica cravada.** A pasta vira um workspace (alias + caminho absoluto; o nome é
   o último trecho do caminho) e fica fixa no menu da esquerda, com as sessões
   embaixo. Se já existe um workspace com o mesmo alias e a mesma pasta, ele é
   reaproveitado.
3. **Terminal direto.** Tocar na pasta, no menu, abre um terminal comum (shell)
   nela, sem lista de harness.
   - Se já houver uma sessão viva dessa pasta, foca a mais recente em vez de criar
     outra.
   - O `+` da linha da pasta sempre cria um terminal novo (shell).
4. **Harness depois.** Com o terminal aberto, a barra de harness fica sempre
   visível em cima dele, com os lançadores que têm comando (hoje `claude`, `agy` e
   `grok`, de `/api/launchers`).
   - Tocar num deles digita o comando nesse mesmo terminal, com Enter.
   - Quando o harness termina, volta ao shell da pasta.
   - A aba e a linha da sessão no menu passam a mostrar o nome do harness.

Decisões [orquestrador, aprovadas junto]:
- O `+` da barra de abas abre uma escolha entre as pastas cravadas e "Abrir outra
  pasta…"; escolher uma pasta cria um terminal shell nela.
- O seletor antigo de lançador ao criar a sessão deixa de existir.
- Os lançadores continuam configuráveis no ⚙. Os de comando vazio (shell) não
  aparecem na barra de harness.
- Pastas ocultas (que começam com `.`) ficam escondidas por padrão, com um botão
  para mostrar.
- O nome do harness vem do registro de sessões na máquina (§9): escolher o harness
  grava o rótulo, o comando e a retomada do lançador na entrada da sessão, com o
  mesmo CAS de sempre. Assim o APK, a web e outro aparelho mostram igual.

### 7.4 Videowall: aba Mural, só na web [dono, 2026-11-02]

Referência dele: o videowall da Intelbras (Defense IA), com 1, 4, 6, 8, 9, 13, 16, 20, 25,
36 ou 64 divisões e um modo de divisão personalizado. Nas palavras dele: "A divisão tem que
ser livre, mas com presets, como em programas de videowall."

Vale **só na web em tela larga**, a partir de 600 px (o mesmo limite do menu, §7.2). No
celular e no APK continua um terminal por vez.

1. **Mural é uma aba.** A aba "Mural" fica fixa à esquerda das abas de terminal e não fecha.
2. **Presets automáticos [mudou em 2026-11-02, por pedido do dono: no ultrawide os fixos
   esticavam].** Você escolhe o tamanho; a tela escolhe quantos cabem.
   - Quatro botões: 1, 2, 3 ou 4 linhas. As colunas saem da área do Mural, para cada quadro
     ficar perto de 4:3 a 16:10 (alvo: o meio da faixa, ~1,46). Quadro menor que 60 colunas ×
     14 linhas na letra de 11 px não entra; a densidade que não cabe some da barra.
   - O ícone de cada botão mostra a grade e o número de quadros desta tela. Medido: ultrawide
     3440×1440 dá 2, 8, 18 ou 32; Full HD dá 1, 4, 12 ou 16.
   - "Destaque" liga e desliga o 1º quadro em 2×2 no canto (precisa de 2+ colunas, 2+ linhas e
     sobra de quadro).
   - [decisão minha] A conta é feita como se o menu estivesse aberto: abrir e fechar o menu não
     muda quantos quadros cabem, só alarga cada um.
   - A disposição (lista de quadros) é a mesma em todo aparelho. Na tela menor aparecem os
     primeiros, e a barra diz quantos ficaram "fora desta tela".
   - Os presets fixos de antes (1, 4, 6, 8, 9, 13, 16, 3×2, 4×3, 5×5) viram o automático mais
     parecido; o motor traduz o id antigo ao ler e ao gravar.
3. **Personalizado.**
   - Escolhe a grade base: colunas e linhas, de 2 a 8 cada.
   - Arrastar por cima dos quadradinhos junta um retângulo num quadro só, quantas vezes
     quiser. Um quadradinho não fica em dois quadros. A junção que cortaria outra é
     recusada; a que cobre outra inteira a absorve.
   - Cada quadradinho que sobra vira um quadro 1×1.
   - "Separar" desfaz a junção selecionada, "Limpar" volta à grade base e "Salvar como…"
     dá um nome.
   - Os layouts salvos aparecem na barra junto dos presets, com contorno tracejado, e
     podem ser apagados.
4. **Conteúdo dos quadros:** qualquer sessão de qualquer workspace.
   - Arraste a sessão do menu, ou uma aba da barra de abas, para dentro do quadro. A aba
     continua aberta.
   - Soltar num quadro ocupado troca as duas de lugar, se a sessão arrastada já estava
     noutro quadro; senão, substitui.
   - Quadro vazio mostra "arraste uma sessão". O × do quadro tira a sessão do mural.
   - A sessão que está num quadro aparece apagada no menu.
   - Sessão encerrada sai do quadro sozinha. Workspace sem conexão mantém o quadro.
5. **Uso.**
   - Clicar num quadro manda o teclado para ele (borda clara). Com o teclado no quadro,
     Esc vai para o programa: o `claude` usa Esc para interromper.
   - Duplo clique (ou ⤢) amplia o quadro. Ele vira o terminal normal da sessão, com a barra
     de harness e a barra de teclas.
   - [decisão minha] Esc volta ao mural enquanto o teclado não estiver dentro do terminal.
     Logo depois de ampliar, o teclado está no botão "← Mural". Clicar no terminal dá o
     teclado a ele; aí "← Mural" volta.
   - O cabeçalho do quadro mostra a bolinha de estado (§9.1) e "workspace · harness".
6. **Tamanho [decisão minha; mudou em 2026-11-02, por decisão do dono].** Enquanto o Mural
   está em uso, cada sessão fica no tamanho do quadro dela.
   - O quadro é um terminal do tamanho dele, com a letra do terminal principal (§9). Em
     quadro pequeno a letra desce até 11 px para caber pelo menos 60 colunas. Colunas e
     linhas saem da caixa do quadro, e o quadro recalcula sozinho quando muda de tamanho.
   - Ele anexa como cliente normal (sem `ignoreSize`) com esse tamanho e manda `resize`
     quando o quadro muda de tamanho.
   - Quem usa a sessão depois, no painel principal ou no celular, retoma o tamanho. O tmux
     (`window-size latest`) passa a usar o cliente que digita por último.
   - Ao voltar do quadro ampliado, o quadro reanexa para retomar o tamanho dele.
   - A escala por CSS só protege o instante em que a sessão ainda está noutro tamanho.
   - A lista de sessões ainda informa `window_width` × `window_height`, mas o mural não usa mais.
7. **Custo [decisão minha].** Cada quadro ao vivo é um WebSocket, um xterm e uma conexão
   SSH do motor até a máquina.
   - No máximo **16 quadros ao vivo** (continua 16 com os automáticos; no ultrawide, 3 e 4
     linhas passam disso). Os quadros ocupados além do 16º, na
     ordem de leitura, mostram o cabeçalho com o estado e "Pausado". O duplo clique amplia.
   - No máximo 3 quadros conectando ao mesmo tempo. O `sshd` começa a recusar conexões
     quando há 10 sem autenticar (`MaxStartups` 10:30:100, o padrão).
   - Fora da aba Mural, ou com a página escondida por 30 s, os quadros desconectam.
8. **Onde fica guardado.** Os layouts salvos e a disposição (layout + sessão de cada quadro)
   ficam no `state.json` do motor da web (§13), não no navegador. O mural reabre igual.
   Exportar e importar não levam o mural.
9. **Cores:** as do resto da tela, sem neon. Estado: verde trabalhando, âmbar esperando,
   cinza parado.

## 8. Arquitetura

**Um motor e uma tela, os mesmos nos dois lugares.** [decisão minha, aceita pelo
dono como "cada um roda de maneira autônoma"]

```
                 tela única (web: TypeScript + xterm.js)
                              │
  APK Android ─ WebView ─ canal privado ─ motor Go embutido ─SSH (chave do app)─▶ máquinas
  Navegador  ─ browser ─ HTTP/WS + token ─ motor Go na VPS ──SSH (chave da VPS)─▶ máquinas
```

- **Motor (Go):** um código só. Faz SSH (`golang.org/x/crypto/ssh`), gerência de
  sessões tmux, SFTP para o editor (`github.com/pkg/sftp`), cadastro de
  aliases e workspaces e verificação de host key.
- **Tela (web):** um código só. TypeScript, `xterm.js` no terminal e CodeMirror 6
  no editor [decisão minha: é mais leve e se comporta melhor em toque que o
  Monaco].
- **Contrato tela↔motor igual nos dois:** REST em JSON para cadastro e ações, e um
  WebSocket por aba de terminal. **Frames binários** levam os bytes crus do
  terminal nos dois sentidos. **Frames de texto** levam JSON de controle
  (`resize`, `ping`/`pong`, `exit`, `error`).
- **APK:** casca Android mínima (Kotlin) com WebView carregando a tela
  **empacotada no APK**. O motor Go roda embutido.
- **Duas versões do APK (flavors `generico` e `pessoal`):** a genérica sai sem seed.
  A pessoal copia `seed.json` do build para a pasta de dados na primeira execução e
  passa `--seed <arquivo>` ao motor. O motor aplica o seed **uma vez só** (vira
  `seedApplied` no state): state vazio recebe os aliases, workspaces, lançadores e
  host keys; state que já tenha dados não recebe nada; em qualquer caso a marca fica
  e o seed nunca volta, mesmo que o usuário apague tudo. Seed inválido é erro
  claro e nada é gravado. O import pela API continua sem aceitar host keys. A
  pessoal também copia a chave do build para `id_ed25519` antes do motor subir (§10).
  O canal entre tela e motor
  **não pode ser acessível a outros apps do aparelho** sem um segredo. O mecanismo
  fica com o construtor: `gomobile bind`, binário Go chamado pela casca, localhost
  com token aleatório por execução ou ponte JS. Requisito: um único código Go para
  o motor.
- **Web:** `pier serve` na VPS, escutando **só** em `100.64.0.1:7681`, com a
  tela embutida no binário. Sem TLS, porque o WireGuard já cifra.
- **Independência:** o APK não fala com a VPS e a VPS não fala com o APK. Cada
  cliente tem a própria lista de aliases e workspaces. O que eles compartilham são
  as sessões tmux nas máquinas (§9).

## 9. Sessões e tmux

**A sessão mora no tmux da máquina remota.** Por isso ela sobrevive ao app morrer
e aparece nos dois clientes.

- **Isolamento [decisão minha]:** o motor usa um servidor tmux próprio
  (`tmux -L pier`) e não toca nas sessões nem no `~/.tmux.conf` do usuário. A
  barra de status do tmux fica desligada, porque as abas do app já fazem esse
  papel.
- **Criar:** abre um shell na pasta do workspace, sem comando (§7.3). Escolher o
  harness depois digita o comando no terminal aberto e grava, na entrada da sessão,
  o rótulo, o comando e a retomada do lançador. Quando o `claude` termina, você
  continua no shell, na raiz do repo [decisão minha].
- **Registro de sessões, guardado na máquina [decisão minha]:**
  - Cada máquina tem um arquivo de registro, por exemplo
    `~/.local/state/pier/sessions.json`, com um item por sessão: id, pasta,
    comando, rótulo, ordem e estado (`viva` ou `arquivada`).
  - A sessão tmux correspondente se chama `pier-<id>`.
  - O registro é a fonte da verdade para lista, ordem e arquivamento. Ele
    sobrevive a `kill-session` e a reboot, e os dois clientes leem o mesmo arquivo.
  - A escrita é atômica e com trava, porque APK e web podem escrever ao mesmo
    tempo. O mecanismo exato fica com o construtor.
- **O que cada workspace mostra:** os registros encontrados **na máquina dele**
  cuja pasta é igual à dele. Não é preciso ID comum entre clientes: a sessão
  aberta pelo APK aparece na web se a web tiver um workspace para a mesma máquina
  e pasta.
- **Arquivar [dono]:** **encerra** a sessão tmux para liberar memória e
  mantém o registro em "Arquivadas".
- **Reabrir uma arquivada:** cria uma sessão nova na mesma pasta, com o comando
  de retomada do lançador (§6).
- **Encerrar:** mata a sessão e apaga o registro.
- **Interrompida [decisão minha]:** um registro `viva` sem sessão tmux, por
  exemplo depois de um reboot da máquina, aparece com ícone próprio e as ações
  Reabrir e Arquivar. Nada some sem aviso.
- **Anexar:** conexão SSH com PTY do tamanho da tela, anexando à sessão tmux. O
  resize da tela vira `window-change` no SSH.
- **Dois clientes na mesma sessão** (Fold + PC): os dois veem a mesma tela. Quem
  manda no tamanho é o cliente usado por último. A opção do tmux que faz isso fica
  com o construtor, verificada contra o tmux 3.4 e o 3.5a.
- **Fechar a aba ou ir para segundo plano:** desanexa. A sessão continua.
- **Rolagem:** o histórico fica no tmux, não no `xterm.js`. Arrastar o dedo no
  terminal tem que rolar o histórico do tmux. Ver §14.
- **tmux ausente** na máquina: erro claro com o comando de instalação. O motor
  nunca instala nada sozinho.

### 9.1 Estado da sessão: trabalhando ou parado [dono]

O dono precisa saber, sem abrir a aba, se o agente está trabalhando ou
parado. Os ícones aparecem no menu e nas abas, **fáceis de ver** e com
**movimento** enquanto o agente trabalha.

| Estado | Quando | Ícone (direção; o desenho final sai no plano) |
|---|---|---|
| **Trabalhando** | o comando está rodando e saiu algo no terminal há pouco | bolinha **pulsando** (animação contínua) |
| **Esperando você** | o comando está rodando e não sai nada há alguns segundos | bolinha cheia e parada, na cor de destaque |
| **No shell** | o comando terminou e voltou ao prompt | bolinha vazada, cinza |
| **Interrompida** | há registro, mas não há sessão tmux | ícone de "reabrir" (↻) |
| **Sem conexão** | a máquina não responde | ícone riscado ou tracejado |

- **Forma e movimento, não só cor:** precisa dar para distinguir os estados
  também no Fold fechado e sob sol. Paleta sóbria, sem neon.
- **Detecção [decisão minha]:** o motor consulta o tmux de cada máquina a cada 1
  ou 2 s enquanto alguém está olhando (no APK, só com o app em primeiro plano).
  Compara um checksum da tela ativa de cada sessão (`tmux capture-pane`)
  entre uma consulta e a seguinte; trabalhando é a tela ter mudado nos últimos
  3 s. Quando a tela muda entre duas consultas, a mudança conta desde a consulta
  anterior, se ela foi há 3 s ou menos; assim "parado" aparece no tempo certo.
  O horário da última saída do painel só serve de filtro barato. Precisa
  ser assim porque o `agy` redesenha quadros idênticos enquanto está parado
  (medido em 2026-11-01). Continua valendo o processo em primeiro plano no
  painel.
- **Os limiares de "há pouco" e "alguns segundos" ficam com o construtor**, mas
  **validados na prática com `claude` e `agy`** reais antes de fixar.
  - **Hipótese a testar:** o `claude` redesenha o spinner enquanto pensa, e por
    isso gera saída contínua.
- **Sem notificação push na v1 [decisão minha]:** o pedido foi "pelo menos" o
  ícone. Avisar com o app fechado exigiria manter o app vivo em segundo plano no
  Android.

## 10. Chaves e segurança

- **Chave do APK [dono]:** ed25519 gerada no primeiro uso, no aparelho (versão
  genérica). A privada **nunca sai do aparelho** pela API e não aparece em log. Fica
  em claro, com modo 0600, na pasta privada do app (`filesDir/pier`), gerada pelo
  motor com `--gen-key`. A decisão original previa cifra com o Android Keystore; a
  Plano 2 (P2-R2) trocou por esse arquivo, e o código não usa Keystore. Em ⚙ aparece
  a pública no formato OpenSSH, com botões de copiar e compartilhar, e a linha
  pronta para colar em `authorized_keys`.
- **Chave do APK pessoal [decisão do dono, 2026-11-02]:** a versão pessoal embute
  uma chave gerada no PC, `%USERPROFILE%\.pier\fold\id_ed25519` (ed25519, comentário
  `pier-celular`), já cadastrada com `from="100.64.0.4"` (IP do Fold na Tailscale)
  no `authorized_keys` das 3 máquinas. O build copia a chave para
  `assets/id_ed25519` só logo antes do Gradle e apaga a cópia no fim. As saídas do
  pessoal ficam em `%USERPROFILE%\.pier` (`build\` e `dist\`), fora de pasta sincronizada com a nuvem. O
  APK grava a chave em `dataDir/id_ed25519` antes do motor subir (`installKey`).
  Quando a chave embutida existe, ela vence a que estiver no aparelho, inclusive a
  gerada por uma instalação anterior. Não há passo de copiar/colar a chave no Fold.
  A versão genérica gera a própria chave no aparelho e nunca embute chave, seed,
  token nem senha. O `scripts/build-apk.ps1` confere no próprio build, antes de
  copiar cada APK, que o genérico não tem a chave nem o seed, e que o pessoal tem a
  chave de origem. Tokens e senhas não são conferidos.
  - Revogação: apague a linha `pier-celular` do `authorized_keys` das 3 máquinas
    (vps, mini e ryzen). Sem a linha, a chave deixa de entrar na hora.
- **Risco aceito [decisão do dono, 2026-11-02]:** qualquer app instalado no Fold pode
  ler os assets de outro APK: o `base.apk` é legível por todos, e a chave fica nele
  para sempre. Com o `from=`, o tráfego desse app sai pelo IP do Fold, então o
  `from=` não protege a chave dentro do aparelho. Quem tiver adb no Fold também pode
  puxar o APK (`pm path`). Desligar a depuração depois da instalação. Em suspeita:
  revogar a linha `pier-celular` das 3 máquinas, gerar outra chave e outro build.
- **Cadastro no host [decisão minha]:** a linha de `authorized_keys` deve ser
  colocada com `from="<IP Tailscale do aparelho>"`, para que só o aparelho use a
  chave. A linha pronta da tela é idempotente: se já existe uma linha com o mesmo
  tipo e o mesmo blob, ela não mexe no arquivo, mesmo que as opções (`from=`) ou o
  comentário sejam outros.
- **Revogação [decisão minha]:** para tirar o acesso de um aparelho, apague a linha
  `pier-…` (o comentário do aparelho) do `authorized_keys` de cada máquina
  (vps, mini e ryzen) e, se quiser, apague a host key e o alias no app. Sem a linha,
  a chave deixa de entrar na hora.
- **Chave da web:** a que a VPS já tem (`/root/.ssh/id_ed25519`), que já alcança
  mini e ryzen. Nenhuma chave nova.
- **Host key [decisão minha]:** confiança no primeiro uso, mostrando o
  fingerprint. Se mudar depois, a conexão é **bloqueada** com aviso claro, e
  liberar exige apagar a host key salva em ⚙. Não existe "aceitar mesmo assim" com
  um toque.
- **Auth da web:** token por dispositivo, mantido da spec anterior:
  `pier token mint <label>` gera 32 bytes aleatórios, imprime uma vez e guarda só
  o sha256. Também há `pier token list` e `pier token revoke <label>`. A
  comparação é em tempo constante e 5 falhas por IP por minuto devolvem 429.
- **Motor da web roda como root [decisão minha]:**
  - Ele precisa de `/root/.ssh/id_ed25519`, e copiar essa chave para outro
    usuário é proibido.
  - O dono já entra na vps como root, e `claude` e `agy` estão em
    `/root/.local/bin`. Rodando como root, as sessões da vps abertas pelo APK
    (alias `root@vps`) e pela web são do mesmo usuário e aparecem nos dois.
  - Mitigação: escuta só no IP Tailscale, token obrigatório, systemd e log no
    journald.
  - Para o workspace da própria vps, o motor pode usar o tmux local direto em vez
    de SSH para si mesmo. Fica com o construtor.

## 11. Editor

- Abre como **mais uma aba**, só quando pedido. [dono]
- **Como achar o arquivo [decisão minha]:** no `⋯` do workspace, "Abrir
  arquivo" abre uma busca por nome (fuzzy) sobre os arquivos do repo
  (`git ls-files`, com `find` limitado como fallback). Não há árvore de pastas.
- CodeMirror 6, com realce de sintaxe pela extensão, busca e salvar.
- **Salvar** grava via SFTP, numa conexão SSH separada da do terminal.
- **Conflito:** se o arquivo mudou no disco depois de aberto (por exemplo, o
  agente editou), salvar avisa e oferece recarregar ou sobrescrever.
- Limite de 1 MB e só texto [decisão minha].

## 12. Voz: ditado ao vivo [dono]

- **Botão de microfone** na barra de teclas.
- **Regra: primeiro o ditado do próprio CLI** da sessão. O botão aciona a tecla de
  voz configurada no item do lançador: F5 no `agy`, segurar para falar no
  `claude`, `/voice` no `grok`.
- Para isso funcionar do celular, o **motor leva o microfone do aparelho até a
  máquina remota**:
  - pelo túnel SSH (encaminhamento reverso para `127.0.0.1:4713` na máquina);
  - falando o protocolo de áudio que o `parec` e o SoX entendem (`PULSE_SERVER`),
    do mesmo jeito que o `agy mic-serve`;
  - a sessão tmux nasce com `PULSE_SERVER` apontando para esse túnel.
- **Isso é risco.** Antes de qualquer coisa, um **teste curto** prova se o áudio
  chega e quais dos três CLIs transcrevem. O resultado decide como construir a
  parte de voz.
- **Reserva, sempre disponível:** a caixa de ditado do Pier, acima do teclado,
  com o texto aparecendo enquanto você fala. Você corrige e toca Enviar (com ou
  sem Enter).
  - No APK, usa o reconhecimento de voz do Android.
  - Na web, usa o do navegador.
  - Grátis.
- **Instalar SoX ou `pulseaudio-utils` nas máquinas** só com o OK do dono.
  O motor nunca instala nada.
- O ditado do `grok` exige SuperGrok (pago). Fica opcional e nunca é o caminho
  padrão.

## 13. Dados de cada cliente

- **APK:** armazenamento local do app (aliases, workspaces, lançador, host keys
  confiadas, abas abertas e ordem dos workspaces).
- **Web:** arquivo `state.json` em `/var/lib/pier/`, com escrita atômica. Não
  guarda credencial SSH. Também guarda os layouts e a disposição do Mural (§7.4).
- **Formato [decisão minha, trocado do SQLite no plano]:** o mesmo arquivo JSON
  nos dois clientes. Os dados são minúsculos, e o JSON evita dependência nativa no
  APK.
- **Exportar/importar [decisão minha]:** um JSON com aliases, workspaces e
  lançador, **sem chaves e sem tokens**, para cadastrar uma vez e levar para o
  outro cliente. No APK, importar usa o seletor do Android; exportar só existe na
  web (§7.1).

## 14. Pontos difíceis e riscos

| Ponto | Por que é difícil | Direção |
|---|---|---|
| Rolagem com tmux em toque | Com o tmux redesenhando a tela, o histórico não fica no `xterm.js` | Modo mouse do tmux ou copy-mode acionado pelo gesto. Testar cedo no Fold. |
| Android matando o app | Conexões caem em segundo plano | Reconexão rápida ao voltar. A sessão está no tmux, então nada se perde. Serviço em primeiro plano só se o teste mostrar necessidade. |
| Canal tela↔motor no APK | Porta em localhost é visível a outros apps | Segredo por execução, ou canal que não seja socket. |
| Teclado virtual + WebView | IME, autocorreção e teclas especiais | Barra de teclas própria e entrada sem autocorreção. Testar Ctrl+C no `claude`. |
| Build Android do Go | Exige NDK, que não está instalado | Instalar o NDK pelo Android Studio no início. Alinhar a versão do Go. |
| Detectar "trabalhando" × "esperando" | Heurística por saída recente pode errar, por exemplo com um relógio no prompt ou um agente que pensa em silêncio | Validar cedo com `claude` e `agy` reais, ajustar os limiares e, se preciso, ter regra por comando do lançador |
| Microfone do celular no CLI remoto | Precisa falar o protocolo de áudio do `parec`/SoX pelo túnel SSH, e cada CLI aciona a voz de um jeito | Teste curto antes de tudo. Se falhar, a caixa de ditado do Pier vira o caminho principal. |
| Registro de sessões com dois escritores | APK e web podem gravar ao mesmo tempo | Escrita atômica com trava na máquina |
| Motor da web como root | Superfície ampla | Escuta só no IP Tailscale, token obrigatório, ACL Tailscale documentada como endurecimento opcional |

## 15. Critérios de sucesso

1. **Com a VPS desligada**, o APK no Fold abre `claude` no workspace do ryzen
   usando a chave do app.
2. Com o `claude` rodando, **matar o app** pelos recentes e reabrir devolve a
   mesma aba na mesma sessão, com a saída intacta, em até 5 s no Wi-Fi [decisão
   minha].
3. Uma sessão aberta no APK aparece na web (iPad) no workspace da mesma máquina e
   pasta, e anexa.
4. Subir/descer e arquivar feitos num cliente aparecem no outro ao atualizar a
   lista.
5. Cadastrar um alias (colar `ssh://`, Testar, Salvar) e um workspace (alias,
   pasta, Salvar) leva no máximo 4 toques cada um, fora a digitação.
6. Editar e salvar um arquivo faz `git diff` no host mostrar a mudança. Salvar um
   arquivo que o agente alterou nesse meio-tempo mostra o aviso de conflito.
7. `Ctrl` sticky + `C` interrompe o `claude`. `Esc` e as setas funcionam com o
   Fold aberto e fechado.
8. Web: `http://100.64.0.1:7681` no iPad, com token, cumpre 3, 4 e 6.
9. O terminal aguenta 500 KB de saída contínua sem travar a interface.
10. Com o `claude` trabalhando, o ícone pulsa no menu e na aba. Quando ele para e
    espera entrada, o ícone muda em até 5 s.
11. **Arquivar** tira a sessão do tmux (`tmux -L pier ls` deixa de listá-la) e a
    mostra em "Arquivadas" nos dois clientes. Reabrir inicia na mesma pasta com o
    comando de retomada.
12. Depois de reiniciar uma máquina, as sessões que estavam vivas aparecem como
    **Interrompida**, com a opção Reabrir.
13. **Voz:** numa sessão `agy`, tocar no microfone e falar faz o texto aparecer no
    prompt do `agy`. Para `claude` e `grok`, vale o que o teste de voz provar. Sem
    ditado do CLI, a caixa de ditado do Pier mostra o texto enquanto você fala e o
    envia ao terminal.
14. Cada etapa passa no PC (e, para o APK, no emulador) antes de ir para o Fold.
15. **Abrir pasta (§7.3):** `+` do menu → máquina → navegar desde a home →
    "Abrir esta pasta" deixa a pasta cravada no menu. Tocar nela abre um shell
    nessa pasta; tocar de novo foca o mesmo terminal.
16. **Harness depois (§7.3):** com o shell aberto, tocar em `claude` na barra de
    harness roda o `claude` nesse terminal. A aba e o menu mostram "claude" também
    no outro cliente, depois de atualizar a lista.
17. **Mural (§7.4):** na web em 1000 px, escolher o preset 6 e arrastar três sessões de
    máquinas diferentes (do menu e da barra de abas) mostra as três ao vivo, com a bolinha
    de estado. Recarregar a página reabre o mesmo mural.
18. **Tamanho no mural:** com a sessão num quadro do mural, `tmux -L pier display-message -p -t
    '=pier-<id>:' '#{window_width}x#{window_height}'` mostra o tamanho do quadro. Abrir a mesma
    sessão no painel principal, numa janela estreita (400 px), e tocar nela retoma o tamanho
    estreito; ao voltar ao mural, o quadro reanexa e a sessão volta ao tamanho do quadro.
19. **Personalizado:** grade 4×3, juntar dois retângulos e "Salvar como…" com um nome. O
    layout aparece tracejado na barra, continua lá depois de reiniciar o motor e pode ser
    apagado. Em 400 px a aba Mural não aparece.

## 16. Ordem sugerida [decisão minha]

1. Teste curto de voz: microfone remoto.
2. Motor + tela rodando no PC Windows contra o ryzen. É o ciclo de teste mais
   rápido.
3. APK: casca, motor embutido e chave própria. Primeiro no emulador, depois os
   testes 1, 2 e 7 no Fold.
4. Web na VPS: tokens e systemd.
5. Editor.
6. Voz, conforme o resultado do teste.

## 17. Fica com o construtor

Framework da tela (ou nenhum), o mecanismo do canal tela↔motor no APK (respeitando
§8), os nomes exatos e o mecanismo das opções
do tmux, os addons do `xterm.js`, o layout do repositório, os detalhes de teste (a
spec anterior sugeria um servidor SSH real em Go para testes de integração; parece
bom) e o acabamento visual dentro da paleta neutra.
