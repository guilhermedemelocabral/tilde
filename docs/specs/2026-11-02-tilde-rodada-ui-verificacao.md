# Tilde: rodada de interface — verificação

**Data:** 2026-11-08 · **Branch:** `tilde-rodada-ui` (worktree `%LOCALAPPDATA%\pier-dev\wt-pastas`) ·
**Spec:** `docs/specs/2026-11-02-tilde-rodada-ui-design.md` · **Plano:** `docs/plans/2026-11-02-tilde-rodada-ui.md`.

Fecha a rodada (Tarefas 1 a 13 e a junção M das rodadas de 08/11). Os números de cada tarefa foram medidos na
hora, no commit indicado na tabela da seção 3 (a fonte é o commit; os relatórios de trabalho ficam fora do git).
Os da Tarefa 13 foram medidos para este documento. A seção 6 diz, por heurística e por dimensão, quais achados que
baixaram a nota de 08/11 estão fechados; a seção 6.4 traz a reavaliação de 09/11 (critique 29/40, audit 15/20).

## 1. Como foi medido

- **Motor:** o motor local isolado em `127.0.0.1:47690` (registro `.local/state/pier-dev` nas máquinas), com 9
  tarefas semeadas em 6 projetos nas 3 máquinas (vps, ryzen, mini) e 4 delas no Mural. As semeadas só foram
  lidas. Cada checagem que precisou digitar ou encerrar usou uma tarefa criada pela API e encerrada no fim.
- **Navegador:** só headless (o dono não quer janela abrindo). Tarefas 1 a 12: puppeteer-core ou Playwright.
  Tarefa 13: Playwright Python 1.58 headless, contexto novo por largura, token injetado no `localStorage`.
- **Larguras da Tarefa 13:** 3440×1263, 1920×1080 e 1280×800 com mouse; 884×1104 (Fold aberto), 820×1180 (iPad),
  412×915 e 390×844 com toque emulado (`is_mobile`, `has_touch`, `pointer: coarse`).
- **Estados que um shell não mostra** (trabalhando, esperando): injetados na listagem `/api/sessions` pelo
  navegador (a tarefa de verdade seguia no shell), e cobertos por testes puros.
- **Capturas e scripts da Tarefa 13** (fora do git, na pasta de rascunho da sessão): `scratchpad\tilde\dev\t13\`
  (`verify.py`, `live.py`, `measure.py`, `axsum.py`, `fix1.py`; resultados em `verify.json`, `live-antes.json`,
  `live-depois.json`, `measure-antes.json`, `fix1.json`). A cola com o DOM que só esses scripts conferem (quem
  anuncia a faixa, o foco que sai do chip) não tem teste no repositório: o vitest roda sem DOM.

## 2. Suítes no fim

```
npx tsc --noEmit -p .        (sem saída)
npx vitest run               Test Files 39 passed (39) · Tests 805 passed (805)
scripts\build.ps1            OK: motor/pier.exe
  index.js 457,24 kB (gzip 127,03) · index.css 40,60 kB (gzip 8,05)
  à parte: settings 9,28 kB · wall-editor 6,28 kB · folder-picker 4,85 kB
detector (detect.mjs --json ui/index.html ui/src)   [] antes e depois da Tarefa 13
```

O motor não mudou na Tarefa 13 (o `go test ./...` da Tarefa 1 e da junção M segue valendo). Os testes subiram
de 252 (Tarefa 1) para 805. O detector lê o código-fonte e não vê o DOM montado pelo `h()` nem as cores das
variáveis; o modo por URL dele pede o pacote `puppeteer`, que não está instalado, então o que ele não vê foi
medido no navegador (seções 3 e 4).

## 3. O que cada tarefa mediu

| Tarefa (commits) | Medido |
|---|---|
| 1 · `activity` no motor (`db5673d`) | `Session.activity` em RFC 3339 a partir do `cksum` do `capture-pane` (ou `window_activity`); testes do motor com as strings literais; vitest 252. |
| 2 · Modelo do menu (`0804b47`) | `menu-model.ts` puro: 55 testes (busca sem acento, Recentes, Não lidas, `relTime`); suíte 307. |
| 3 · Menu estilo ZCode (`1d986a9`) | Linha aberta com `--tab-on`, barra de 2 px no acento e `aria-current`; toque longo de 400 ms abre o ⋯ sem abrir tarefa; a 390×600 a lista transborda 618 > 432 e um arrasto rápido rola 186 px sem diálogo. Suíte 321. |
| 4 · Teclado no menu (`6494068`) | Paradas de Tab do topo ao `#main`, só o Mural aberto: **66 → 11**. Uma parada só na árvore, setas, → e ←, Shift+F10. Suíte 342. |
| 5 · Nova tarefa (`5d62538`, `ce09ffa`) | Lista de projetos com filtro; "início · máquina"; ocupado: lista com opacidade 0,6, sem clique, e um segundo Enter não faz segundo pedido (1 pedido). `--muted` sobre `--bar` 5,74:1. Suíte 378. |
| 6 · Onde estou (`1d4e0d1`) | Abre no Mural sem piscar o vazio (sonda de 5 ms nunca viu `#empty`); a aba ativa fica dentro da tira 4 de 4 vezes (`scrollLeft` 0, 159, 423, 687). Máquina nas abas com `--muted` (5,09/5,74:1; `--dim` dava 3,51 e 2,68). Suíte 392. |
| 7 · Cores e estado (`92d70c2`) | Só "trabalhando" pulsa; com movimento reduzido, 0 elementos animados. ANSI 1–15 com ≥ 4,5:1 sobre `--term-bg`; `minimumContrastRatio` ativo (`#282828` pedido saiu `#818181`, 4,57:1). Suíte 415. |
| 8 · Teclado e diálogos (`03e38c8`, `0e75c64`) | Link "Ir para o conteúdo" é a 1ª parada (1 Tab + Enter chega ao `#main`); 12 paradas até o `#main`. Ctrl+Shift+M sai do terminal. ⋯ do celular na árvore de acessibilidade (1×1 visível só ao leitor). Suíte 448. |
| M · Junção de 08/11 (`88af3e8`, `afe066e`) | Ajustar: grade 2×2 com as 4 tarefas, sem quadro vazio; barra do Mural 45 px (= `WALL_BAR_H`), cabeçalho do quadro 34 px (= `TILE_CHROME_H`), gap 3 px (= `WALL_GRID_GAP`). `--warn` único `#d8c08e`: 9,52/8,54/8,99/7,57/5,78:1 sobre frame/bar/side/tab/tab-on (o `#e0a94f` dava menos em todas). Suíte 475. |
| 9 · Ações de risco (`9a0e303`) | `grep "confirm("` em `ui/src`: 7 → 0. Arquivar com Desfazer de 5 s. `/api/pubkey`: 1 pedido por página (antes 1 por carga e 1 a cada ⚙). Aviso no celular 360×780: 328 px de largura. 0 `pageerror`. |
| 10 · Fold e textos (`f400913`, `9272c99`) | Toque: 17 teclas de 44×44, 21 botões de linha de 44×44, abas, cabeçalho e linhas com 44 de altura; confirmações no meio com o fundo escurecido, só os ⋯ ancoram; Mural a partir de 600 px também no APK. |
| 11 · Uma conexão só (`5d632be`, `ab45970`) | Queda: "Reconectando… (tentativa 1, 2, 3)" a 910/1380/2435 ms, some a 4448 ms; o que se digitou fora do ar não chegou ao socket nem à tela. "Conectando…" depois de 1 s ou na hora da tecla recusada. Recuo 0,5/1/2/4/5/5 s. Suíte 686. |
| 12 · Limpeza (`067d706`, `14fa437`) | Polling recua 2, 4, 8, 16 e 30 s depois de erro; Mural escondido: 4 xterm → 0 → 4 na volta; repintura por linha devolve o foco à linha certa 5 de 5. Pacote 468,95 → 454,2 kB (gzip 130,10 → 126,1). Suíte 758. |
| 13 · Acabamento (`343e7df`, `1709bd5` e a correção da revisão) | Seção 4. Suíte 805. |

## 4. Tarefa 13: §7 e o adendo de 08/11

### 4.1 Faixa preta no terminal (achado `C-P3-5`)

O `xterm.css` pinta o `.xterm-viewport` de `#000`, e ele entra no pacote depois do `styles.css`: com duas classes
o empate era dele. A regra nova tem três (`styles.css:803`). Pixels no respiro do `.xterm` (4 px em cima, 6 à
esquerda), nas 7 larguras:

| | (1,1) | (3,2) | (5,3) | (2,8) |
|---|---|---|---|---|
| com a regra | 22,24,27 | 22,24,27 | 22,24,27 | 22,24,27 |
| a mesma página com a regra apagada da folha | 0,0,0 | 0,0,0 | 0,0,0 | 0,0,0 |

`22,24,27` é o `--term-bg` (`#16181b`).

### 4.2 Chip "‹agente› rodando ▸"

Regra pura em `harness.ts:46-80` (`runningAgent`, `harnessView`, `chipToggle`, `chipDropsFocus`; 17 testes): o
chip aparece com o estado `working` ou `waiting` e um comando que não é o shell padrão (`cmd` vazio ou só de
espaços). O nome é o do lançador daquele comando ("claude", não o rótulo "claude 2"). O ▸ abre a barra só naquela
tarefa; parar o agente ou trocar de tarefa recolhe de novo. Se o chip some com o foco nele (o agente parou), o foco
vai para o terminal: medido com o foco no chip e o estado voltando ao shell, o foco terminou no campo do xterm.

Medido com o estado injetado na listagem, nas 7 larguras (altura da barra e do terminal em px):

| Estado | 3440 / 1920 / 1280 (mouse) | 884 / 820 / 412 / 390 (toque) | O que se vê |
|---|---|---|---|
| shell | barra 45 | barra 57 | "Neste terminal: claude agy grok" |
| trabalhando, claude | barra 45, chip 32 | barra 57, chip 44 | "claude rodando ▸", lançadores escondidos |
| toque no chip | barra 45 | barra 57 | "claude rodando ◂" + lançadores, `aria-expanded="true"`, o foco fica no chip |
| esperando, rótulo "claude 2" | barra 45 | barra 57 | continua aberto ("claude rodando ◂") |
| trabalhando, shell padrão | barra 45 | barra 57 | barra inteira (shell não vira chip) |
| de volta ao shell | barra 45 | barra 57 | barra inteira |

A barra e o terminal não mudam de altura em nenhuma troca (terminal: 1167, 984, 704, 943, 1019, 754 e 683 px,
iguais do começo ao fim em cada largura), então o agente não recebe `resize` quando o chip aparece. O teste
`styles.test.ts` amarra a altura do chip à da tecla (32 e 44). Capturas: `<largura>-4-chip.png`,
`<largura>-5-chip-aberto.png`.

### 4.3 Configurações em seções

`<details>` com o título no `<summary>` (`settings.ts:55`): Máquinas, Lançador, Tela, Chaves das máquinas e
Exportar / importar (mais "Chave deste aparelho" quando o motor tem chave). Medido a 1920, 884 e 390:

- 5 seções, 0 abertas ao abrir ⚙; o foco inicial é "Fechar".
- Linha da seção: 36 px com mouse, 44 no toque (`--hit`).
- Árvore do Chrome (CDP): cada `summary` é `DisclosureTriangle` com o nome da seção, focável, `expanded=false`;
  1 Tab a partir de "Fechar" chega em "Máquinas" e Enter a abre (`expanded=true`).
- O + de Máquinas desceu para dentro da seção, como "Adicionar máquina" (nada clicável no `summary`).
- Erro de carga numa seção fechada a abre (`fail`, `settings.ts:60`). Medido a 1920 com `/api/aliases` abortado:
  só "Máquinas" abriu, com "sem conexão com o motor" na região de alerta dela; as outras quatro ficaram fechadas.
  Com o motor fora do ar as três seções que carregam (Máquinas, Lançador, Chaves das máquinas) abririam juntas,
  cada uma com o mesmo erro.

Capturas: `1920-6-config.png`, `1920-7-config-maquinas.png`, `390-7-config-maquinas.png`, `fix1-1920-config-erro.png`.

### 4.4 "Carregando projetos…" (adendo de 08/11)

A primeira listagem tem três desfechos: carregando, chegou, falhou (`menu-model.ts:51`, `firstListState`). A
escolha do texto é pura (`menu-model.ts:79`, `emptyNote`; 8 testes nos dois).

- **Carregando:** a primeira listagem foi segurada no navegador por 800 ms. Nas 7 larguras o `#ws-list` dizia
  "Carregando projetos…" com `aria-busy="true"`; depois dela, 10 linhas de tarefa e sem `aria-busy`. Por máquina
  diz "Carregando máquinas…", Recentes e Não lidas "Carregando tarefas…".
- **Falhou:** com `/api/sessions` abortado desde o começo, a 1920 e a 390, o menu dizia "Não consegui carregar os
  projetos.", sem `aria-busy`, e a faixa vermelha de cima dizia "sem conexão com o motor · Tentar de novo".
  Desbloqueado o pedido, o polling encheu o menu (10 linhas, sem `aria-busy`, faixa fora). Uma falha depois de uma
  listagem que chegou não volta o menu a nenhum dos dois.

### 4.5 O ⋯ da linha contra o título (achado 8 de 08/11)

Caixa do texto do título (por `Range`, uma por linha) contra o ⋯ e a alça, com o mouse em cima de cada linha:

| Largura | Antes (`14fa437`) | Depois |
|---|---|---|
| 1920 | 9 linhas, **1 coberta**: "Corrigir timeout do proxy de streaming" (tempo "3h"), título até x 274,2, ⋯ desde x 269: 5,2 × 19 px | 10 linhas, 0 cobertas; título até x 256,1 no máximo, ⋯ desde x 269 |
| 3440 | — | 10 linhas, 0 cobertas (menu de 320 px, mesmas caixas de 1920) |
| 1280 (menu de 240 px) | — | 10 linhas, 0 cobertas; título até x 184,4, ⋯ desde x 189 |
| 884, 820, 412, 390 (toque) | 390: 9 linhas, 0 cobertas | 10 linhas, 0 cobertas (o ⋯ fica numa coluna própria, x 271–315 a 390) |

Linhas de projeto (nome e máquina contra +, ⋯ e alça) com o mouse em cima: 6 de 6 sem cobertura a 3440, 1920 e
1280. A correção: com mouse, a coluna do tempo tem pelo menos 34 px (`styles.css:1794`) e existe também na linha
sem tempo (`sidebar.ts:544`); o título acaba 4 px antes do ⋯, conta que `styles.test.ts` refaz com os valores do
CSS.

### 4.6 Leitor de tela: regiões vivas e árvore de acessibilidade

Mural a 1920 com 4 quadros, cada socket abrindo 2,5 s depois (rede lenta simulada no navegador), e depois uma
queda (o servidor fecha todos):

| | Antes (`14fa437`) | Depois |
|---|---|---|
| Regiões vivas na página | 12 (4 nos quadros) | 8 (0 nos quadros sem foco) |
| Abertura lenta | 4 × "Conectando… — o que você digitar agora não chega" e 4 × "Conectado." | 0 |
| Queda, sem foco no Mural | 4 × "Reconectando…" e 4 × "Conectado de novo." | 0 |
| Queda, foco no terminal do 2º quadro | — | 1 × "Reconectando…" e 1 × "Conectado de novo." |

A regra é pura (`reconnect.ts:145`, `bannerSpeaks`, 2 testes): o terminal principal sempre anuncia, um quadro só
com o foco dentro dele. A faixa pede a regra desde a criação, com o lugar dela (`createLinkBanner("main")` no
terminal, `"tile"` nos quadros), e de novo a cada foco que entra ou sai do quadro. Medido: com o Mural, a faixa do
terminal principal tem `role="status"` e as 4 dos quadros não têm papel. A faixa à vista segue igual em todos os
quadros. Perder a rede até o motor continua anunciado pela faixa de erro da lista (`#banner`, `role=alert`); uma
queda só do socket, com o foco fora do Mural, não é anunciada.

Árvore de acessibilidade (Playwright `aria_snapshot`, 1920 e 390):

- Menu: `tree "Projetos e tarefas"` > `treeitem "api-loja vps" [expanded] [level=1]` > `group` > `treeitem
  "Verificar api-loja, No shell, no Mural, agora" [level=2]`, com "Nova tarefa em api-loja", "Ações do projeto
  api-loja" e "Ações da tarefa …" nomeados. Igual a 390.
- Mural: 4 `group "Quadro n: título · máquina"`, cada um com "Ampliar", "Ações da tarefa …", "Tirar do mural" e
  `textbox "Terminal: título"`.
- Abas na tela inicial: `button "Mural"` a 1920; a 390 a tira está vazia (abaixo de 600 px não há aba Mural).
- ⚙: `dialog "Configurações"` com `heading` de nível 2, cada seção um `group` com `heading` de nível 3.
- Estado vazio: com mouse (590×800, e 1920 depois de fechar a última aba) mostra "No terminal, Ctrl+Shift+M
  devolve o teclado ao menu." (`term-keys.ts:33`, `layout.ts:83`); no toque (390) a dica não aparece
  (`styles.css:518-531`).

### 4.7 Cada largura

| Largura | `pageerror` | Mural na tela inicial | Barra de teclas com a tarefa aberta | Menu ao abrir |
|---|---|---|---|---|
| 3440×1263 | 0 | sim, 4 quadros | não (mouse) | aberto |
| 1920×1080 | 0 | sim, 4 quadros | não | aberto |
| 1280×800 | 0 | sim, 4 quadros | não | aberto (240 px) |
| 884×1104 (Fold aberto) | 0 | sim, 4 quadros | sim | aberto |
| 820×1180 | 0 | sim, 4 quadros | sim | aberto |
| 412×915 | 0 | não (abaixo de 600 px) | sim | fechado |
| 390×844 | 0 | não | sim | fechado |

O único erro de console foi o 404 de `/api/pubkey` ao abrir ⚙ (motor sem chave própria; resposta esperada, uma
por página desde a Tarefa 9).

## 5. Os 16 achados de 08/11, hoje

| # | Achado | Hoje | Onde |
|---|---|---|---|
| 1 | Tab preso no terminal | Resolvido (Tarefa 8): Ctrl+Shift+M sai do terminal principal e dos quadros; a dica está no ampliado e no estado vazio | `term-keys.ts:19-20`, `terminal.ts:265`, `wall-tile.ts:365` |
| 2 | ANSI perto de 3:1 | Resolvido (Tarefa 7): paleta neutra com ≥ 4,5:1 e `minimumContrastRatio` 4,5 | `styles.css:51-65`, `term-theme.ts:9`, `terminal.ts:65`, `wall-tile.ts:96`, `styles.test.ts:67` |
| 3 | "Esperando você" sem destaque, contador e título | Resolvido: barra âmbar no quadro, número na máquina e no projeto fechados e no ☰, título "(N) Tilde" | `styles.css:2438`, `sidebar.ts:332`, `layout.ts:152`, `page-title.ts:4` |
| 4 | Tarefa nova fora do Mural; Mural só por arrasto | Resolvido (Tarefa 9): tarefa nova vai ao primeiro quadro livre; "Pôr no Mural…" e "Tirar do Mural" no ⋯ | `wall-slots.ts:74`, `session-dialogs.ts:125,132` |
| 5 | Arquivar encerra o agente sem aviso | Resolvido (Tarefa 9): "Arquivada · Desfazer" por 5 s, e só então encerra | `archive.ts:1-6`, `defer-queue.ts:33` |
| 6 | Queda silenciosa; digitação descartada | Resolvido (Tarefa 11): faixa "Reconectando…/Conectando…", entrada bloqueada com aviso; na Tarefa 13 só o quadro com foco anuncia | `reconnect.ts:80,127,145`, `link-banner.ts:22`, `terminal.ts:198` |
| 7 | "sem conexão: hostkey-unknown" cru | Resolvido (Tarefa 9): texto do teste de endereço e "Confiar…" na própria linha | `forms.ts:47`, `sidebar.ts:257`, `dialogs.ts:11`; na faixa do terminal, `forms.ts:70`, `terminal.ts:214` (revisão final) |
| 8 | ⋯ da linha cobre o título | Resolvido (Tarefa 13), medido na seção 4.5 | `styles.css:1794`, `sidebar.ts:544` |
| 9 | `WALL_GRID_GAP = 2` contra `gap: 3px` | Resolvido (junção M), amarrado por teste | `wall-fit.ts:96`, `styles.test.ts:282` |
| 10 | "Pier" visível | Resolvido (Tarefa 10): título, arquivo exportado, `app_name` e mensagem do motor dizem Tilde; as chaves internas `pier.*` ficam (spec §8) | `ui/index.html:8`, `settings.ts:261`, `android/app/src/main/res/values/strings.xml:3`, `motor/internal/registry/registry.go:131` |
| 11 | 7 `confirm()`; diálogos sem `aria-labelledby` | Resolvido: `confirmDialog` do app, 0 `confirm(` em `ui/src`; `aria-labelledby` no `<h2>` | `choices.ts:125`, `layout.ts:201` |
| 12 | 16 xterm vivos com o Mural escondido; menu refeito por campo invisível | Resolvido (Tarefa 12): o Mural escondido libera os terminais; o menu repinta só a linha cujo HTML mudou | `wall.ts:841,854`, `morph.ts:74,136` (`signatureOf`) |
| 13 | Alvos < 44 px; ⋯ só por toque longo | Resolvido (Tarefa 10): camada `pointer: coarse` com 44 px; ⋯ à vista em toda linha no toque | `styles.css:2774` |
| 14 | Mural nunca no APK | Resolvido (Tarefas 10 e 12): o Mural depende só da largura (≥ 600 px), Fold aberto incluído; a capa (360–412 px) segue sem Mural | `state.ts:62` |
| 15 | Escala de letra plana (11–18 px) | Resolvido (Tarefa 12): 12/14/16 px em `--text-*`, piso de 12, teste barra px solto | `styles.css:84`, `styles.test.ts:562` |
| 16 | Celular abre em "Nenhuma tarefa na tela" com trabalho vivo | Resolvido no texto: "Nenhuma tarefa aberta" e "N tarefas em M máquinas. Escolha uma no menu."; abaixo de 600 px não há Mural, por decisão do dono (spec §1) | `view.ts:62` |

**Revisão final, I1 (09/11):** cada gravação do Mural relê `GET /api/wall` e reaplica só a mudança desta tela, uma gravação por vez (`wall-intent.ts`, `wall-sync.ts`), e o Mural relê ao voltar à página ou à janela; medido com duas páginas a 1920: B pôs uma tarefa no fim, A (ainda com 4 quadros) criou outra pelo + e o motor ficou com as 6; B, sem ter visto a de A, tirou a sua e a de A ficou; no foco, A mostrou a mudança de B e, sem mudança, não refez nenhum quadro.

## 6. Comparação com as notas de 08/11 e de 02/11

Sem nota nova aqui. Para cada heurística e dimensão, os achados que a baixaram e onde estão hoje.

### Critique de 08/11: 21/40 (instantâneo `.impeccable/critique/2026-11-08T20-57-11Z__ui-index-html.md`, fora do git; as notas estão transcritas abaixo)

| Heurística (nota) | O que baixou | Hoje |
|---|---|---|
| 1 Status do sistema (2) | "Esperando você" num ponto de 12 px; máquina sem contagem; queda de socket invisível | Fechados: achados 3 e 6 |
| 2 Mundo real (2) | "hostkey-unknown", "harness", "alias", "shell 2" | Fechados: "hostkey-unknown" (7), "alias" na tela (Tarefa 10) e "harness" (a barra se chama "Lançadores", a dica de ⚙ › Lançador não usa a palavra; "Host keys" virou "Chaves das máquinas"). Aberto: "shell 2", o rótulo que o motor dá à tarefa sem título |
| 3 Controle e liberdade (2) | Arquivar encerra o agente; Tab preso no xterm | Fechados: achados 5 e 1 |
| 4 Consistência (2) | Tarefa/sessão/terminal/quadro para a mesma coisa; âmbar para "esperando" e "sem conexão" | Vocabulário de §1 aplicado (Tarefa 10). O âmbar segue nos dois de propósito: é um papel só, "espera ou aviso" (`--warn`, junção M) |
| 5 Prevenção de erro (2) | Arquivar sem confirmação; toque no nome da pasta cria sessão | Fechados: Desfazer (5) e o toque no projeto só abre e fecha (Tarefa 3) |
| 6 Reconhecimento (2) | ⋯ só por toque longo no celular; dois chips "4" iguais no Fold | Fechados: ⋯ à vista no toque (13) e a barra do Mural com "1 2 3 4" e o rótulo "linhas", a contagem só na nota (Tarefa 10) |
| 7 Flexibilidade (2) | Zero atalhos; Mural só por arrasto | Fechados: Ctrl+Shift+M, teclado da árvore, Shift+F10, "Pôr no Mural…" (1, 4). Sem atalho para trocar de tarefa (Ctrl+1..9) nem "próxima que espera" |
| 8 Estética (3) | "vps" e "mural" repetidos em toda linha | Máquina numa etiqueta cinza só na linha do projeto; Mural vira um glifo pequeno |
| 9 Recuperação (2) | Erro de máquina em código cru | Fechado: achado 7 |
| 10 Ajuda (2) | Toque longo e atalhos sem pista | O atalho de saída aparece na dica do ampliado ("Esc volta ao Mural · Ctrl+Shift+M sai do terminal"), na descrição do campo do terminal e, com mouse, no estado vazio, como a spec §4.2 pede (`term-keys.ts:26-33`, `wall.ts:232`, `layout.ts:83`). O toque longo continua sem pista na tela; o ⋯ à vista faz o mesmo |

### Audit de 08/11: 14/20

| Dimensão (nota) | O que baixou | Hoje |
|---|---|---|
| Acessibilidade (2) | Teclado preso; foco perdido na repintura do menu | Fechados: achado 1; repintura por linha com o foco devolvido 5 de 5 (Tarefa 12); só o quadro com foco anuncia (4.6) |
| Performance (3) | xterm vivos com o Mural escondido; menu refeito por campos invisíveis | Fechado: achado 12 |
| Responsivo (3) | Sem camada `pointer: coarse`; 22 alvos < 44 px | Fechado: achado 13 |
| Theming (3) | Tema do terminal cravado sem paleta ANSI | Fechado: achado 2; tokens prontos para os temas (Tarefa 7); faixa preta fora (4.1) |
| Integridade (3) | Gap divergente; "Pier" | Fechados: achados 9 e 10 |

### Critique e audit de 02/11: 23/40 e 13/20

Os achados da critique de 02/11 (`docs/specs/evidence/2026-11-02-critique-design.md`) entraram na spec como as
fases 1 a 6. Os que baixaram cada heurística e estão fechados: tarefa aberta sem marca e aba ativa fora da tira
(1: Tarefas 3 e 6); "WORKSPACES", "harness" e números de quadros na barra (2: Tarefas 10 e 13);
foco no `body` depois do ⋯ (3: Tarefa 8); `+` com cinco sentidos, "Subir" ambíguo, campo de caminho sem estilo (4:
Tarefas 3, 5 e 10); "Encerrar sessão" fixo no pé do menu e criação silenciosa de terminal (5: Tarefas 3 e 9);
títulos cortados em ~10 caracteres e três "~" iguais (6: menu de 320 px a partir de 1600 px, título em 2 linhas,
"início · máquina"); 62 botões e 20 alças no menu de 240 px e barra de teclas no PC (8: ações só no hover e
barra de teclas fora com mouse); estado vazio falso com 9 tarefas e "Destaque/Separar" sem motivo (10: Tarefas 6
e 9).

No audit de 02/11 (`docs/specs/evidence/2026-11-02-audit-tecnico.md`: 7 P1, 14 P2, 13 P3), a spec pôs cada
entrada numa fase, e os commits das Tarefas 7 a 13 (seção 3) as dão como feitas; a Tarefa 13 fechou o
`C-P3-5` (4.1). Esta verificação não refez a medida de cada uma. Ressalvas conhecidas: `C-P3-13` foi descartado
na spec (o U+FFFD vinha do script de teste); `C-P2-7` (título apertado no menu de 240 px) melhorou com a largura
ajustável e o título em 2 linhas, sem largura mínima garantida para o título.

### 6.4 Reavaliação de 09/11: critique 29/40, audit 15/20

Feita em 867199c pelo mesmo método de 08/11 (spec §7): A, revisão de design sem ver as notas antigas; B, detector e
overlay headless em 4 vistas; C, audit técnico. Navegador headless no motor de teste. O instantâneo completo é
`.impeccable/critique/2026-11-09T03-34-14Z__ui-index-html.md` (fora do git).

| | 02/11 | 08/11 | 09/11 |
|---|---:|---:|---:|
| Critique (/40) | 23 | 21 | **29** |
| Audit (/20) | 13 | 14 | **15** |
| P1 | — | 5 | 4 |

- Critique por heurística: 3 em H1 a H9, 2 em H10 (sem lista de atalhos nem "?").
- Audit por dimensão: 3 em acessibilidade, performance, responsivo, tema e integridade.
- Detector: `detect.mjs --json ui/index.html ui/src` → `[]` (101 arquivos). No overlay, 2 achados reais e leves:
  `.ses-title` com 14/18 px (1,29) e a sombra larga de `#menu-modes`.
- Os 4 P1 de 09/11 ficam para a próxima rodada:
  1. "Esperando você" fraco no Mural e na mesma cor do acento e do foco.
  2. Arquivar para o agente com um toque, e o aviso não diz isso.
  3. Fold aberto apertado: menu de 240 px e Mural numa coluna (398 de 644 px).
  4. Teclado no Mural: Tab não passa do quadro 1.

## 7. O que o dono confere num aparelho de verdade

Nada abaixo foi medido num aparelho; tudo foi emulado em headless.

1. **TalkBack no Fold** (capa e aberto): a árvore do menu (setas, abrir e fechar), o ⋯ das linhas, os quadros do
   Mural (só o quadro com foco deve anunciar "Reconectando…"), o chip ("claude rodando, recolhido") e as seções
   de ⚙ ("Máquinas, recolhido").
2. **Toque de verdade**: alvos de 44 px, toque longo de 400 ms no menu, barra de teclas (8 teclas inteiras a 360 px),
   o chip com o dedo, o Mural ao abrir o Fold (o resto da tela não deve pular).
3. **Agente de verdade**: o chip com o estado que o motor detecta num `claude` real aberto pelo lançador (aqui o
   estado foi injetado), inclusive a volta ao shell quando o agente sai. O chip depende da lista de shells do motor
   (bash, zsh, sh, fish e dash, `motor/internal/status/status.go:25`): um lançador cujo comando é outro shell
   (pwsh, ksh, nu) apareceria como agente rodando. E um agente digitado à mão no prompt de uma tarefa de shell
   padrão nunca mostra o chip (a tarefa segue com o comando vazio): a barra fica inteira.
4. **WebView do APK**: o despejo do arquivar adiado no `pagehide`/`visibilitychange` e o `fetch keepalive`; a
   faixa "Reconectando…" numa troca de rede do celular.
5. **Confiar numa máquina nova** contra um servidor de verdade (a Tarefa 9 simulou por interceptação).
6. **NVDA no PC**: o mesmo roteiro do item 1, com o teclado.

Para saber (decisões já tomadas na rodada): o ícone de "interrompida" e o erro de máquina passaram do vermelho
para o âmbar `--warn` (junção M); o arquivar adiado também é despejado quando a aba do navegador fica escondida,
então trocar de aba no PC encerra a janela do Desfazer (Tarefa 9); `wall.ts` segue com 1089 linhas, sem divisão
nesta rodada.
