# Tilde parte 1 — verificação (menu em árvore, pastas nas máquinas, títulos)

**Data:** 2026-11-02 · **Branch:** `tilde-menu` (worktree `%LOCALAPPDATA%\pier-dev\wt-pastas`) ·
**Plano:** `docs/plans/2026-11-02-tilde-parte1-menu-arvore.md`.

Executado pelo controlador. O Chrome do DevTools estava ocupado por outra sessão, então as checagens
de tela rodaram num Chrome próprio (puppeteer, headless), com mouse e com toque emulado por CDP.
Dois motores locais isolados, ambos com `--remote-state-dir .local/state/pier-dev`:
- `127.0.0.1:47690`: `state.json` de teste com 3 máquinas e 5 pastas legadas;
- `127.0.0.1:47695`: só as máquinas, sem pastas (faz o papel de "outro aparelho").

## Suítes (Step 1)

```
go vet ./...                      (sem saída)
go test -count=1 ./...            ok: cmd/pier, api, auth, dirs, hosts, order, registry, sessions,
                                  sshuri, sshx, status, store, title, tmux
go test -tags integration ./internal/itest/ -v   (registro .local/state/pier-it)
  --- PASS: TestListDirsReal · TestIntegration · TestAttachRealSession
  --- PASS: TestPaneTitleReal (6.89s) · TestAttachIgnoreSize (16.29s)
  ok   pier/internal/itest  47.737s
npm test                          Test Files 21 passed (21) · Tests 205 passed (205)
npx tsc --noEmit -p .             (sem saída)
scripts\build.ps1                 OK: motor/pier.exe
```

Os registros de verdade continuaram `"version": 1` no ryzen e no vps depois de tudo.

## Checagens (Step 2)

| # | Resultado |
|---|---|
| 1 | Árvore vps / ryzen / mini, cada máquina com `+`, `⋯` e alça ⠿; pastas embaixo da máquina certa |
| 2 | Migração: as 5 pastas legadas foram para o registro `pier-dev` das máquinas com **os mesmos IDs** (`7db61797`, `77f50bed`, `62d63524`, `cdd9093d`, `c227552b`), `version 2`; o `state.json` ficou sem pastas |
| 3 | `+` da máquina mini abre o navegador de pastas já com "mini" |
| 4 | Fechar `loja-bak` mostra `(5)`; recarregar a página mantém fechada |
| 5 | Renomear à mão ("Meu nome de teste", manual) não é trocado pelo automático; "Voltar ao automático" devolve "Confirmação simples" |
| 6 | Arrastar com o mouse: máquina vps para depois da ryzen (`vps,ryzen,mini → ryzen,vps,mini`); tarefa da 1ª para a última posição; soltar fora da lista não muda nada |
| 7 | Celular (400 px, toque): segurar 600 ms a alça e arrastar reordena; arrastar a linha sem segurar não reordena; arrastar a alça sem segurar não reordena |
| 8 | Mural: arrastar uma tarefa da árvore para o quadro 0 funciona; o cabeçalho do quadro mostra o título da tarefa |
| 9 | Outro motor, sem pastas no `state.json`, vê as mesmas pastas, tarefas e títulos; pasta cravada nele aparece no primeiro, e apagar no primeiro some dele |
| 10 | Máquina fora do ar (`teste-off`, host inexistente): erro "sem conexão: timeout" embaixo da máquina, a pasta legada dela aparece; a listagem volta em 5 s |

Não verificado ao vivo: o destaque de "em andamento" (o claude respondeu em menos de 4 s). Coberto pela
revisão do código (título em `--text-strong` e peso 600).

## Título que cada agente põe (Step 3, ryzen, pasta `/tmp/loja-bak`)

Cada agente pediu confiança na pasta de teste (aceita) e recebeu "Responda apenas: ok".

| Agente | `pane_title` | Vira título |
|---|---|---|
| claude | `✳ Confirmação simples` | "Confirmação simples" |
| codex | `loja-bak` (nome da pasta) | "loja-bak" — repete a pasta (ver achados) |
| grok | `Portuguese request for OK-only response - grok` | igual, com " - grok" no fim (ver achados) |
| agy | o nome da máquina (`maquina`) | nada; a tarefa fica com o rótulo |
| cursor-agent | `Okay Reply` | "Okay Reply" |

Padrão do tmux sem título: o nome da máquina (`maquina` no ryzen, `servidor-exemplo` no vps), medido pelo
`TestPaneTitleReal`.

## Achados da verificação (vão para a correção da revisão final)

1. O título da tarefa fica cortado demais ("Confirm…", "Okay …"): o rótulo do agente disputa o espaço
   com o título, e no celular o menu tem 240 px.
2. As pastas legadas da pasta inicial aparecem com o nome da máquina ("ryzen > ryzen"); a spec §4.3 diz
   que viram `~`.
3. O codex põe o nome da pasta como título, o que só repete a pasta.
4. O grok põe " - grok" no fim do título.

## O que muda para a versão pública

- `--remote-state-dir` e o registro v2 já servem a qualquer pessoa; nada desta parte depende das
  máquinas do dono.
- As pastas morando nas máquinas é o mesmo modelo que o sync da parte 3 vai usar para o resto.
- Os textos que ainda dizem "Pier" mudam na parte 4 (Tilde).

## Depois da correção final (commits 7244569, 33c5266, d3c3268)

Conferido no motor local isolado, com as pastas legadas migrando de novo do zero:
- as pastas iniciais viraram `~` embaixo de vps, ryzen e mini (V2);
- no celular o menu tem 320 px e o título aparece quase inteiro; o título completo vai no `title` da
  linha ("Revisa os testes do motor de pastas e o arrasto no celular · shell") (V1);
- `folders-cache.json` aparece na pasta de dados do motor (pastas conhecidas sobrevivem a reiniciar com
  a máquina desligada);
- V3 e V4 (título = nome da pasta; " - grok" no fim) cobertos por testes do motor.

No PC (tela larga) o menu continua com 240 px e um título longo ainda corta ("Revisa os te…").

**Limpeza:** as tarefas de teste foram encerradas pelo motor; `~/.local/state/pier-dev` e `pier-it`
apagados no ryzen, vps e mini; 0 sessões no `tmux -L pier`; registros de verdade continuam `version 1`.
Os agentes guardaram `/tmp/loja-bak` como pasta confiável (efeito do teste, inofensivo).

## Pendências para as próximas partes

- Comentário desatualizado em `migrate` (service.go, "não segura as outras nem a listagem").
- `TestHungTitleWriteDoesNotDelayList` não distingue gravação síncrona de assíncrona; apertar o limite.
- Menu do PC com 240 px corta títulos longos (alargar ou deixar arrastar a borda).
- Toque longo na alça: conferir no Fold (o `contextmenu` do Android é bloqueado durante o gesto).
- Segundo motor que migra as mesmas pastas iniciais perde os IDs antigos dele (decisão: atualizar o VPS
  primeiro; o APK pessoal ainda não tem abas abertas).
- Menores adiados: resposta de criar máquina com `order` 0; mensagem de `delta` não inteiro;
  `SetStateDir` aceita `.`; testes de borda (80 runas, `HostShort`); cache do arquivo sem `fsync`.
