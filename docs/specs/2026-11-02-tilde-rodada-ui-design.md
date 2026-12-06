# Tilde: rodada de interface depois do critique e do audit

**Data:** 2026-11-02 · **Branch:** `tilde-rodada-ui` (sai do `master` em `bea9002`).

## 0. De onde vem

O dono pediu um "impeccable critique" e um "audit" da tela web. As notas foram **23/40** no design
(Nielsen) e **13/20** no técnico (0 P0, 7 P1, 14 P2, 13 P3). As evidências estão em:

- `docs/specs/evidence/2026-11-02-critique-design.md` (avaliação A: revisão de design);
- `docs/specs/evidence/2026-11-02-critique-detector.md` (avaliação B: detector e medidas);
- `docs/specs/evidence/2026-11-02-audit-tecnico.md` (audit técnico, com arquivo:linha de cada achado).

Os ids de achado deste documento (`A-P1`, `C-P2-6` etc.) apontam para esses arquivos: "A" é a
avaliação de design e "C" é o audit.

Respostas do dono:

- **Prioridade:** o menu estilo ZCode.
- **Escopo:** tudo (os 5 problemas do design e os 34 itens do audit).
- **Máquina:** etiqueta de texto cinza.
- **Tela inicial no PC:** o Mural.

Ele também pediu "Roda todas, sequencialmente": as fases abaixo rodam em ordem, sem pausa entre elas.

Achado descartado: os títulos com U+FFFD (`C-P3-13`). Eles vieram do script de teste, porque o `curl`
do Windows estragou o acento; com UTF-8 de verdade o título é gravado certo.

## 1. Regras que valem em todas as fases

- **Palavras:** máquina, projeto e tarefa, em todo texto visível. "Workspace", "sessão" e "alias"
  saem da tela; o código e a API continuam com os nomes de hoje.
- **Visual:**
  - sem neon, brilho ou glow;
  - neutros escuros;
  - o acento areia `#d8c08e` continua.
- **Temas:** Claro, Escuro e OLED são a parte 4 e não entram aqui. Esta rodada deixa as cores
  prontas para eles (fase 2).
- **Mural:** a partir de 600 px, na web e no APK com o Fold aberto (decisão do dono em 08/11; antes era só na web). Esta rodada não muda o motor do Mural.
- **Testes:**
  - regra pura (sem DOM) com teste vitest;
  - mudança de motor com `go test`;
  - toda fase termina com os testes, o `tsc` e o build passando.
- **Registro das máquinas:** nada desta rodada grava nele, além do que já grava hoje.
- **Commits:** com `git -c user.name=pier -c user.email=pier@local`, caminhos explícitos e o trailer
  `Co-Authored-By`. Nunca entram os arquivos de outros trabalhos que estejam na mesma pasta.

## 2. Fase 1: menu estilo ZCode (`shape` + `distill`)

Modelo: as capturas do ZCode que o dono mandou ("Olha como é a filtragem lateral do zcode. Eu quero
isso").

### 2.1 Cabeçalho do menu

- **Título:** "Tarefas".
- **🔍 Busca:** um campo que filtra enquanto você digita, pelo título da tarefa, pelo nome do projeto
  e pelo nome da máquina, sem distinguir maiúscula nem acento. Esc limpa o campo e o fecha.
- **⚲ Filtro:** um popover com 4 modos, e o atual marcado com ✓:
  - **Por projeto** (o padrão);
  - **Por máquina** (é o "By group" do ZCode; é suposição minha, e o dono pode corrigir);
  - **Recentes**;
  - **Não lidas**.

  O modo escolhido fica salvo no aparelho.
- **+ Nova tarefa:** abre a escolha de projeto da seção 2.5.

### 2.2 Modo Por projeto (o padrão)

- **Projetos:** uma lista só, com uma linha por projeto (pasta). Cada linha tem o ▸/▾, o nome e a
  máquina em texto cinza ao lado ("api-loja  vps").
- **Ordem:** as máquinas na ordem delas e, dentro de cada uma, as pastas na ordem delas. Os projetos
  de uma mesma máquina ficam juntos, e arrastar só reordena dentro da mesma máquina.
- **Projeto aberto:** mostra as tarefas.
  - Cada linha de tarefa tem o ícone de estado, o título (até 2 linhas) e o tempo desde a última
    atividade ("agora", "5 min", "3h", "2d").
  - Ficam visíveis as 5 primeiras, e depois vem "mostrar mais".
- **Projeto fechado:** mostra, em vez da contagem, um ponto âmbar se alguma tarefa dele espera
  você.
- **Tarefas sem projeto:** as da pasta de início (`~`) ficam numa seção "Tarefas" no fim, com a
  máquina em cinza em cada linha.

### 2.3 Os outros modos

- **Por máquina:** a árvore de hoje (máquina > projeto > tarefa), com as linhas de tarefa novas.
- **Recentes:** todas as tarefas numa lista só, da mais recente para a mais antiga. Cada linha mostra,
  em cinza, "projeto · máquina".
- **Não lidas:** as tarefas com atividade depois da última vez que você as abriu neste aparelho,
  mais todas as que esperam você. A ordem é a mesma de Recentes. Sem nenhuma, mostra "Nada novo".

### 2.4 Linha de tarefa e ações

- **No PC (ponteiro fino):**
  - O ⋯ e a alça ⠿ aparecem só ao passar o mouse ou com o foco do teclado na linha.
  - O ⋯ abre o mesmo menu de ações de hoje.
- **No toque:**
  - Segurar a linha por 400 ms abre o menu de ações.
  - Não há alça. Reordenar fica no menu (Subir e Descer).
- **Linha da tarefa aberta:** fundo `--tab-on`, uma barra de 2 px no acento à esquerda e
  `aria-current="true"`.
- **Tarefa que está no Mural:** deixa de aparecer apagada e ganha um glifo pequeno de Mural depois do
  título (achado `A-P1`).
- **Agente:** o nome só aparece quando não é o shell padrão.

### 2.5 Nova tarefa e adicionar projeto

- **Nova tarefa** (o + do cabeçalho do menu e o + de cada projeto):
  - Pelo + de um projeto, cria a tarefa direto nele, como hoje.
  - Pelo + do cabeçalho, abre uma lista de projetos com campo de filtro. Cada item mostra a máquina
    em cinza, e as três `~` viram "início · vps", "início · ryzen" e "início · mini". O último item é
    "Outra pasta…", que abre o navegador de pastas.
- **Adicionar projeto…:** fica no rodapé do menu, como texto, e abre o navegador de pastas. O + do
  topo da página deixa de abrir pasta.
- **Navegador de pastas:**
  - ganha um campo de filtro na lista;
  - marca com "já é projeto" as pastas que já estão no menu;
  - "Subir" passa a se chamar "Pasta acima";
  - o campo de caminho ganha o estilo dos outros campos (achado `C-P2-14`) e um rótulo visível.

### 2.6 Onde estou

- **Abas:** cada aba mostra o título e a máquina em cinza.
- **Quadros e ampliado:** o cabeçalho de cada quadro do Mural e a barra do ampliado mostram
  "título · máquina".
- **Celular:** a aba ativa rola para ficar visível sempre que muda.
- **Tela inicial** (decisão do dono em 08/11):
  - A partir de 600 px (a web larga e o APK com o Fold aberto), sem aba de tarefa aberta, a tela abre
    no Mural.
  - Abaixo de 600 px (celular e Fold fechado), sem aba aberta, o texto diz "N tarefas em M máquinas.
    Escolha uma no menu."

### 2.7 Largura do menu

- **Ajuste:** arrastar a borda direita muda a largura, de 240 a 420 px. A largura fica salva no
  aparelho.
- **Padrão:** 320 px em telas a partir de 1600 px e 240 px nas menores.
- **Celular:** abaixo de 600 px nada muda; o menu continua por cima, com `min(320px, 85vw)`.

### 2.8 Teclado no menu

O menu passa a ter uma parada de Tab só. Dentro dele:

- ↑ e ↓ andam pelas linhas;
- → abre um grupo e ← fecha;
- Enter abre a tarefa ou o projeto;
- a tecla de menu de contexto, ou Shift+F10, abre as ações.

Estrutura para leitor de tela: `role="tree"` / `treeitem` com `aria-expanded` e `aria-level` (achados
`C-P2-3` e `C-P3-2`). Os modos de lista (Recentes e Não lidas) usam `role="listbox"`.

### 2.9 Motor

- **`Session` ganha `activity`:** o horário da última vez que a tela da tarefa mudou, em RFC 3339.
- **Fonte:** o motor já guarda quando o conteúdo mudou (o `cksum` do `capture-pane`) e o
  `window_activity` do tmux. Vale o primeiro; sem ele, o segundo.
- **Por quê:** o `agy` redesenha quadros iguais parado e atualiza o `window_activity` sem mudar nada
  (comentário em `status.go`).
- **Sem nenhum dos dois:** string vazia, e a tela não mostra tempo.
- **Arquivadas:** não precisam do campo.

### 2.10 Não lidas

- **O que se guarda:** o aparelho guarda `wsId/sid → activity` vista, a do momento em que a tarefa
  esteve aberta na tela (aba ativa ou ampliada), em `localStorage` (chave `tilde.seen`).
- **Quando conta como não lida:** se `activity` passou da vista, ou se o estado é "esperando você".
  Ao abrir a tarefa, ela fica lida.
- **Primeira vez no aparelho (sem chave):** tudo é tido como lido, para não acender a lista inteira.
- **Fora desta rodada:** sincronizar entre aparelhos é a parte 3.

## 3. Fase 2: cores e estado (`colorize`)

1. **"Esperando você"** (achado `A-P1`).
   - Ganha forma própria, diferente do "trabalhando": um ponto com "!" ou uma meia-lua.
   - Ganha uma barra âmbar de 2 px na linha do menu e no cabeçalho do quadro.
   - O título da página vira "(N) Tilde" quando N tarefas esperam, e "Tilde" sem nenhuma.
2. **Movimento reduzido** (achado `C-P3-4`).
   - Só "trabalhando" pulsa.
   - Com `prefers-reduced-motion`, nada se mexe e cada estado se distingue pela forma, não pelo pisca.
3. **Contraste do cinza** (achado `C-P1-1`).
   - `--dim` passa para `#949aa3`.
   - O ícone de estado na aba ativa usa `--muted`.
   - O placeholder usa `--muted` com `opacity: 1`.
4. **Campos** (achado `C-P1-6`).
   - Novo token `--field-border: #6b717a` em input, select e textarea.
   - `--border` fica só para divisores.
5. **Cores do terminal** (achado `C-P2-9`).
   - `TERM_THEME` ganha uma paleta ANSI completa em tons neutros, sem saturar.
   - Passa a ter `minimumContrastRatio: 4.5`.
   - É compartilhado pelo terminal principal e pelos quadros.
6. **Tokens prontos para os temas** (achado `C-P2-10`).
   - `--term` se divide em `--term-bg`/`--term-fg` (constantes) e `--field-bg`/`--inset` (que
     seguem o tema).
   - Tokens novos: `--on-term-dim`, `--focus`, `--scrim` (um alfa só para os dois usos de hoje) e
     `--on-accent`.
   - `TERM_THEME` lê as cores das variáveis CSS, e uma função reaplica o tema a todos os terminais
     abertos.
   - `color-scheme` passa a valer no `:root`, sem trocar de tema nesta rodada.

## 4. Fase 3: teclado e ações de risco (`harden`)

1. **Barra de teclas** (achado `C-P1-2`).
   - Passa a responder também a clique de teclado ou de leitor de tela, com
     `click` e `e.detail === 0`.
   - Ganha `role="toolbar"` e o nome "Teclas do terminal".
2. **Sair do terminal** (achado `C-P1-3`).
   - Ctrl+Shift+M, pelo `attachCustomKeyEventHandler` do xterm 6, tira o foco do terminal: no
     principal vai para o menu (☰ ou a linha ativa), num quadro vai para o próprio quadro.
   - Vale no terminal principal e nos quadros.
   - O atalho aparece na dica do ampliado e no estado vazio.
3. **Foco no layout salvo** (achado `C-P1-4`). O indicador "meu" vira uma borda tracejada, e o
   `outline` fica só para o foco.
4. **Mural sem arrastar** (achado `C-P1-5`).
   - O ⋯ da tarefa ganha "Pôr no Mural…", que pede o quadro numa lista de botões, e "Tirar do
     Mural".
   - No editor Personalizado, Enter seleciona uma célula, as setas estendem a seleção e Enter junta.
   - O editor ganha a dica "Arraste sobre os quadradinhos, ou use Enter e as setas, para juntar".
   - "Separar" e "Destaque" desabilitados dizem o motivo, no `title`.
5. **Mensagens de estado** (achado `C-P1-7`).
   - `role="status"` em `.wall-note` e `.tile-msg`.
   - `role="alert"` em `.harness-err` e `.ws-error`.
   - A mensagem muda dentro de um elemento que já existe na página.
6. **Diálogos** (achados `C-P2-1`, `C-P3-3` e `C-P3-12`).
   - `openDialog` liga o `<h2>` por `aria-labelledby`.
   - Os diálogos de escolha focam a primeira opção habilitada depois de carregar.
   - Os erros de campo ligam por `aria-describedby` e marcam `aria-invalid`.
7. **Foco que se perde** (achado `C-P2-2`). Depois de repintar o rodapé do menu e de fechar um ⋯,
   o foco volta ao controle de origem.
8. **Pular o menu** (achado `C-P2-3`).
   - Um link "Ir para o conteúdo" leva ao `#main`.
   - O `<aside>` ganha o nome "Tarefas".
   - Os títulos passam a ser `h2`/`h3`, no lugar de 11 `section[aria-label]`.
9. **Encerrar e arquivar** (achados `A-P2` e `C-P2-13`).
   - "Encerrar…" vira o último item, em vermelho, do ⋯ da tarefa e do quadro.
   - A confirmação é do próprio app: diz máquina e projeto e avisa "Dá para retomar depois com
     <comando de retomada do lançador>", quando ele existe.
   - O botão fixo "Encerrar sessão" sai do pé do menu.
   - Arquivar mostra "Arquivada · Desfazer" por 5 s.
   - Os 7 `confirm()` passam a usar um `confirmDialog(title, body, {danger})` em cima de
     `openChoices`, com "Cancelar" em foco.
10. **`/api/pubkey` dá 404 a cada carga** (achado B). Descobrir por quê. Se for normal na web, a tela
    para de pedir; se for erro, corrigir.

## 5. Fase 4: Fold e textos (`adapt` + `clarify`)

1. **Alvos de toque** (achado `C-P2-6`).
   - Com `pointer: coarse`, os botões passam a ter pelo menos 44 px, inclusive os do cabeçalho do quadro
     do Mural (o quadro mínimo da grade conta com o cabeçalho de 50 px no toque).
   - `.ws-open` e `.tab-main` ocupam a altura da linha (`align-self: stretch`).
   - `.tree-toggle` ganha `min-width: 32px`.
2. **Barra de teclas no celular** (achado `C-P2-8`).
   - Nova ordem: Esc, Tab, Ctrl, as setas e Enter primeiro, depois Alt e os símbolos.
   - Ela ganha uma tecla Enter.
   - Um degradê na borda avisa que dá para rolar.
   - No PC (`hover: hover` e `pointer: fine`), a barra some.
3. **Menus ⋯ no lugar certo.** No PC, como popover ancorado no botão. Abaixo de 600 px, como folha
   que sobe de baixo.
   - Só os menus ⋯ e as listas de escolha ancoram. A pergunta que não se desfaz (as confirmações da
     seção 4.9) não ancora: no PC fica no meio, com o fundo escurecido; abaixo de 600 px sobe de baixo,
     como o menu. Cancelar em foco e Esc cancela, como em 4.9.
4. **Barra do Mural** (achado `A-P2`).
   - Os botões mostram "1", "2", "3" e "4", e o grupo tem o rótulo "linhas".
   - A contagem de quadros fica só na nota.
5. **Textos** (achados `A-P2`, `C-P3-1` e `C-P2-5`).
   - O glossário da seção 1 vale em toda a tela.
   - "WORKSPACES" vira "Tarefas", que é o cabeçalho do novo menu.
   - "Pier" vira "Tilde" nos textos visíveis e no título da página. As chaves internas de
     `localStorage` e o subprotocolo continuam iguais.
   - "Fechar aba" vira "Fechar aba <título>", e o mesmo vale para Remover e Esquecer.
6. **Rótulo do terminal** (achado `C-P2-4`). O textarea do xterm passa a se chamar
   "Terminal: <título>", em português.
7. **Estado vazio.** Segue a seção 2.6.

## 6. Fase 5: limpeza (`distill` + `optimize`)

1. **Uma conexão só** (achado `C-P2-11`). O cliente de socket compartilhado vai para `reconnect.ts`,
   com fechar, reconectar, ping/pong, `sendText`, `sendJson` e `writeDim`. `terminal.ts` e
   `wall-tile.ts` passam a usá-lo (`createAttachSocket`).
   - O que cada tela fazia diferente fica por opção. Depois de `exit` ou `session_gone`, o terminal
     principal (`exit: "stop"`) marca o fim, deixa o socket para o servidor fechar e nunca reconecta; a
     tela fecha a aba. O quadro do Mural (`exit: "retry"`) fecha o socket na hora e segue tentando pelo
     recuo, porque a sessão pode ainda existir; o mural o tira da lista quando ela some.
   - **Faixa "Reconectando… (tentativa n)"** (decisão do dono, 08/11). Enquanto o socket está fora do ar,
     o terminal e cada quadro mostram a faixa no topo, com o aviso "o que você digitar agora não chega".
     Nada é enviado nesse tempo (antes `sendText` descartava em silêncio). A faixa some ao reconectar.
     Não aparece com a página escondida de propósito (fecha em 30 s), com a aba fechada ou depois de
     `exit` e `session_gone`. O número é a tentativa em curso, de 1 em diante, e recomeça a cada queda.
   - **Conectando** (rodada de correção 1). Enquanto o socket ainda abre (primeira conexão, troca de aba,
     volta de 30 s escondida, quadro na fila do Mural) a entrada também fica bloqueada. A faixa
     "Conectando…", com o mesmo aviso, aparece depois de 1 s ou na hora em que uma tecla, colagem ou tecla
     da barra é recusada; assim nada é descartado sem aviso e uma conexão rápida não pisca. Ao abrir,
     a faixa sai e a região viva anuncia "Conectado." (ou "Conectado de novo." depois de "Reconectando…").
   - O estado e o texto são puros (`linkStep`, `linkBanner`, `linkRecovered`) e testados; a faixa é uma
     região viva que fica no DOM, e só o texto e o aviso são lidos (o número é `aria-hidden`).
2. **Escalas** (achados `C-P2-12` e `C-P3-9`).
   - `--space-1..6` (2, 4, 6, 8, 12, 16), `--radius-1/2` (4 e 8), `--text-xs/sm/md` (12, 14 e 16 em
     rem) e `--hit` (36 no mouse, 44 no toque).
   - Piso de 12 px no texto.
   - `.key` e `.harness-btn` viram uma classe só.
   - As mensagens ficam em uma classe `.msg` com variantes.
   - Feito (Tarefa 12). Os tokens estão no `:root` e `styles.test.ts` barra o valor solto de volta: toda letra
     vem de `--text-*` (piso de 12 px, a raiz em `100%`), `gap`, `padding` e `margin` usam `--space-*` nos
     degraus da escala, e todo raio é `--radius-*` (mais o filete de 1 px, a pílula e a ponta da folha). A
     letra de 13 px passa a 14 (`--text-sm`), a de 11 a 12 e a de 15 a 16; o raio de 5 e 6 px passa a 4.
     Ficam fora da escala o que o TS copia do CSS (gap e bordas do Mural, `wall-fit.ts`) e os 3, 5, 10 px.
     `--hit` vale 36 px e sobe a 44 px no toque (as regras de 44 px explícitas seguem). Controles de 28, 30 e
     32 px ficam como estão: o `.btn` de 32 px mede a barra do Mural (`WALL_BAR_H`).
   - `.key` serve à barra de teclas e à de harness (só a letra muda dentro da barra de harness); o desenho da
     tecla no toque (`::before`, teclas coladas) é só de `.keys .key`.
   - `.msg` tem a cor por variante (`.danger`, `.warn`, `.ok`, `.info`; sem variante é cinza) e a forma por
     `.line` (reserva uma linha), `.strip` (faixa de barra) e `.box` (aviso em caixa). Saem `.field-error`,
     `.modal-error`, `.test-msg`, `.warn-box`, `.harness-err` e `.ws-error`; `.banner` e `.term-msg` ficam só
     com o arranjo.
3. **Código morto** (achado `C-P3-6`). Saem os seletores e as funções sem uso do relatório.
4. **Breakpoint em um lugar só** (achado `C-P3-7`). `NARROW_PX` passa a vir de um lugar só, com um
   teste que compara o CSS e o TS.
   - `breakpoint.test.ts` lê `styles.css`: todo `@media` de largura tem de ser o `NARROW_PX`, e nenhum módulo
     do TS escreve o limite à mão (`matchMedia` com número solto, `innerWidth` contra um literal).
5. **Build sem apagar o `.gitkeep`** (achado `C-P3-8`). O build da tela deixa de apagar
   `dist/.gitkeep`.
   - O `.gitkeep` vive em `ui/public/` (`publicDir`): o vite esvazia o `dist` do motor e o copia de volta, então
     `npm run build` sozinho deixa o git limpo, e os bundles de hash antigo não se acumulam no binário
     (com `emptyOutDir: false` seria preciso limpar `dist/assets` à mão). `scripts/build.ps1` só confere.
6. **Carregar só o necessário** (achado `C-P3-10`). `wall-editor`, `settings` e `folder-picker` são
   carregados só na hora do uso, com `import()`.
   - `lazy.ts` (`onDemand`) devolve null e avisa quando a carga falha. O pacote inicial passa de 468,95 para
     454,2 kB (gzip 130,1 para 126,1), e os três vêm à parte (4,9, 9,1 e 6,3 kB).
7. **Repintura do menu** (achado `C-P3-11`). O menu repinta só a linha que mudou. O polling recua
   depois de um erro: 2 s, 4 s, 8 s, até 30 s.
   - Polling: depois de 1, 2, 3 e 4 erros a espera é 2, 4, 8 e 16 s, o teto é 30 s e um acerto volta a 2 s
     (`pollDelay`, `poll.test.ts`). `loadViews` deixa o erro subir ao poller depois de mostrar a faixa.
   - Menu: `morph.ts` compara a lista nova (montada fora do documento) com a da tela, filho por filho. Folha:
     a assinatura é o HTML dela (só o que se vê, então `cols`, `rows` e `cmd` não repintam nada); igual guarda o
     nó, diferente troca o nó. Caixa (`data-box`: contêineres de projeto, máquina e lista): a assinatura é só a do
     próprio nó e os filhos são comparados. Sem mudança nenhuma operação; um título novo troca uma linha. O nó
     mantido guarda o clique de quando foi feito, então os cliques leem a tarefa de agora (`taskNow`).
     O foco e as teclas moram em `menu-nav.ts`.
   - O Mural escondido (outra aba) libera os `TileTerm` (xterm e socket), e a volta os refaz.
   - A chave própria do motor deixa de entrar na conta do Mural: só a largura e a primeira listagem decidem.

## 7. Fase 6: acabamento (`polish`) e nova avaliação

- **Faixa preta no terminal** (achado `C-P3-5`): sai.
- **Barra de harness:** com um agente rodando, recolhe para um chip "claude rodando ▸".
- **Configurações:** seções com título que abrem e fecham. A seção Aparência só chega na parte 4.
- **Detector:** roda nos arquivos alterados.
- **Avaliação de novo:** repetir o critique para comparar com 23/40.

## 8. Fora desta rodada

- Temas Claro, Escuro e OLED (parte 4).
- Sincronizar entre aparelhos (parte 3).
- Mural que se preenche sozinho (pergunta provocativa da avaliação A, não pedida).
- Renderer WebGL do xterm (não medido).
- Trocar as chaves internas `pier.*`.
