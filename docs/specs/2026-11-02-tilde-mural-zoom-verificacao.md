# Mural com quadros em ~4:3 e zoom automático — verificação em Full HD

**Data:** 2026-11-02 · **Branch:** `tilde-mural-zoom` · **Plano:** `docs/plans/2026-11-02-tilde-mural-zoom.md`.

Executado pelo controlador num Chrome próprio (puppeteer, `deviceScaleFactor` 1), contra um motor
local isolado (`--remote-state-dir .local/state/pier-dev`) com 12 tarefas reais no ryzen: um `claude`
respondendo a uma pergunta e 11 shells com saídas longas (`ls`, `top`, `seq`, `/etc/services`,
`df`/`free`, `ps`, `/proc/cpuinfo`).

## Medidas (menu lateral aberto)

| Tela | Layout | Quadro (px) | Letra | Terminal | Escala CSS |
|---|---|---|---|---|---|
| 1920×1080 | 4 (2×2) | 785×491 (16:10) | 14 px | 95×28 | nenhuma |
| 1920×1080 | 6 | grande 1046×655, pequenos 522×326 | 14 px | 127×38 / 63×18 | nenhuma |
| 1920×1080 | 9 (3×3) | 522×326 (16:10) | 14 px | 63×18 | nenhuma |
| 1920×1080 | 3×2 | 557×418 (4:3) | 14 px | 67×24 | nenhuma |
| 1920×1080 | 4×3 | 417×313 (4:3) | 11 px | 64×21 | nenhuma |
| 1920×1080 | 16 (4×4) | 391×244 (16:10) | 11 px | 60×16 | nenhuma |
| 1920×1080 | 5×5 | 312×195 (16:10) | 11 px | 48×12 | nenhuma |
| 1920×945 | 9 (3×3) | 450×281 (16:10) | 12 px | 64×18 | nenhuma |

- Antes desta mudança, com a sessão em ~200×50, um quadro 3×3 mostrava a tela inteira encolhida para
  cerca de 30% (letra de ~4 px).
- Agora nenhum quadro usa escala por CSS: o terminal tem exatamente o tamanho do quadro.

## O que vi nas capturas

- 3×3 em Full HD: texto nítido a 14 px; o `claude` redesenhou a resposta na largura do quadro (63
  colunas), com a caixa de entrada e a barra de status inteiras.
- 4×3 e 4×4: 11 px, ainda legível a 60–64 colunas; é o limite do que dá para ler de relance.
- 5×5: 48 colunas a 11 px; legível, mas apertado (é o caso extremo).
- Os layouts 2×2, 3×3, 4×4 e 5×5 deixam faixas laterais (até ~160 px de cada lado no 3×3 com a janela
  maximizada), porque a célula é limitada a 16:10. É o preço de manter os quadros perto de 4:3, como
  pedido. Os layouts 3×2 e 4×3 preenchem a tela.
- Saída impressa antes do quadro anexar aparece quebrada em linhas mais curtas: é o tmux refazendo as
  linhas no tamanho novo; o que chega depois sai certo.

## Ampliar e voltar (1920×945)

- No mural, o quadro 1 deixa a sessão em 63×18.
- Duplo clique: a sessão vai para 202×48 (o painel principal).
- "← Mural": o quadro reanexa e a sessão volta para 63×18, com letra de 12 px e tela 443×252 dentro
  da caixa 450×281.

## Decisões

- `CELL_RATIO_MAX` fica em 16:10 (não 16:9): o dono pediu quadros "em 4×3 ou próxima"; as faixas
  laterais são aceitáveis.
- `TILE_MIN_COLS = 60` e `TILE_FONT_MIN = 11` ficam: abaixo de 60 colunas o `claude` começa a quebrar
  a caixa de entrada; abaixo de 11 px o texto deixa de ser legível em Full HD.

## Limpeza

As 12 tarefas foram encerradas pelo motor, o mural local voltou ao 4 vazio, `~/.local/state/pier-dev`
foi apagado no ryzen, vps e mini, e o motor local foi parado. Os registros de verdade não foram
tocados.

## O que muda para a versão pública

Nada depende das máquinas do dono. A letra do quadro segue a letra escolhida no terminal principal.

## Checagens depois da correção final (commit e2f99bd, 1920×945, 3×3)

| Caso | Resultado |
|---|---|
| Menu lateral fechado | quadro 450×281, letra 12 px, sessão 63×18 (a altura é que limita, então o menu não muda o quadro) |
| Mural escondido e mostrado de novo | tarefa aberta numa aba: sessão 202×50; de volta ao Mural: 63×18, tela 443×252 dentro da caixa 450×281 |
| Ampliar e voltar com Esc | ampliado 231×48 (sem menu); depois do Esc, 63×18 |
| Abrir e fechar o editor Personalizado | quadro e sessão iguais (450×281, 63×18) |
| Redimensionar a janela | 1600×900: quadro 426×266, sessão 60×17; de volta a 1920×945: 63×18 |

Com a correção final, o quadro da sessão ampliada não fica ao vivo enquanto ela está ampliada, então não
disputa o tamanho com o painel principal; ao voltar, ele reanexa e retoma o tamanho.

## Grade automática (commit f652f81)

Pedido do dono, com captura da tela ultrawide dele (3440×1440): "em ultra wide ainda fica ruim,
estica demais. Temos que ver uma forma dinâmica de colocar mais terminais na tela". Mesmo motor
isolado, 18 tarefas shell no ryzen, Chrome sem escala (`deviceScaleFactor` 1).

| Tela (janela) | Linhas | Grade | Quadro (px) | Razão | Letra | Terminal |
|---|---|---|---|---|---|---|
| 3440×1263, menu aberto | 1 | 2×1 | 1596×1166 | 1,37 | 14 px | 194×71 |
| 3440×1263, menu aberto | 2 | 4×2 | 797×582 | 1,37 | 14 px | 96×34 |
| 3440×1263, menu aberto | 3 | 6×3 | 531×387 | 1,37 | 14 px | 64×22 |
| 3440×1263, menu aberto | 4 | 8×4 | 398×290 | 1,37 | 11 px | 61×20 |
| 3440×1263, menu aberto | 3 + destaque | 6×3 | grande 1063×777, pequenos 531×387 | 1,37 | 14 px | 129×46 / 64×22 |
| 3440×1263, menu fechado | 2 | 4×2 | 857×582 | 1,47 | 14 px | 104×34 |
| 1920×1080, menu aberto | 1 | 1×1 | 1572×983 | 1,6 | 14 px | 191×59 |
| 1920×1080, menu aberto | 2 | 2×2 | 785×491 | 1,6 | 14 px | 95×28 |
| 1920×1080, menu aberto | 3 | 4×3 | 417×313 | 1,33 | 11 px | 64×21 |
| 1920×1080, menu aberto | 4 | 4×4 | 391×244 | 1,6 | 11 px | 60×16 |
| 1920×945, menu fechado | 2 | 3×2 | 637×423 | 1,51 | 14 px | 77×24 |

- No ultrawide a grade ocupa a área inteira (3200×1172), sem faixas.
- Na janela de 945 px de altura, 2 linhas dão 3×2 (a área é mais larga que a de 1080), com o menu
  aberto ou fechado.
- Ao vivo, sem recarregar: 3440×1263 → 1920×1080 → 3440×1263 deu 8 → 4 → 8 quadros (a barra diz
  "14 fora desta tela" no Full HD); fechar e abrir o menu manteve 8 quadros (só alargou); ampliar e
  voltar deu 387×68 → 96×34; o Destaque e o botão de 3 linhas gravaram d2, a2 e a3.
- Com 18 tarefas, 3 e 4 linhas no ultrawide mostram "2 pausados": o limite de 16 ao vivo continua.
- O menu: vps e mini sem a `~` ("sem pastas"); ryzen mostra só loja-bak e tmp.

### Revisão independente e correções

Uma revisão do commit achou 2 problemas importantes e 9 menores. Corrigidos:

- **Quadro abaixo de 60 colunas.** O mínimo era conferido antes de a grade limitar a célula a
  16:10. Em 1920×945 com o menu aberto, 4 linhas davam 16 quadros de ~51 colunas. Agora o mínimo
  vale para a célula que a tela mostra: 4 linhas não cabem ali e saem da barra; o salvo `a4` cai
  para 3 linhas (12 quadros, 64×19, letra de 11 px). Um teste varre áreas de 800×500 a 3600×1500.
- **Clique numa tela menor trocava o salvo.** Os botões liam a grade reduzida desta tela como
  escolha. Agora a escolha vem do salvo e o desenho, da tela (`autoBar`, com testes): desligar o
  Destaque de um `d4` numa tela de 3 linhas grava `a4`; clicar no botão já salvo não grava nada.
- Os botões mostram a contagem com o Destaque ligado (5, 15, 29 no ultrawide), não a sem ele.
- Redimensionar espera 200 ms antes de trocar as colunas, para não refazer as conexões dos quadros
  a cada passo do arrasto da janela.
- Com o Mural ainda fechado, a conta usa a área principal: o menu apaga as sessões certas.
- O mínimo de 60 colunas usa a largura da fonte medida no aparelho (a do iPad é mais larga).
- A nota diz "fora do layout" para layouts próprios.

Ficam para depois, porque são raros ou já existiam antes:

- Mover pasta enquanto a `~` aparece ou some no meio do arrasto pode cair uma posição ao lado.
- Pasta renomeada para `~` e sem tarefas some do menu.
- Dois aparelhos com o Mural aberto podem sobrescrever a disposição um do outro (o Mural lê o
  motor só ao abrir a página).

Medido de novo depois das correções (1920×945, menu aberto): 2 linhas = 3×2 (557×418, 67×24,
14 px); `a4` salvo mostra 3 linhas (12 quadros); `d4` salvo mostra 4×3 com Destaque (9 quadros,
grande 101×33). Ultrawide e as checagens ao vivo deram os mesmos números da tabela.
