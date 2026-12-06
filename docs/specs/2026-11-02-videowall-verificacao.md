# Videowall (web) — verificação

**Data:** 2026-11-02 · **Branch:** `pier-pastas` (worktree `%LOCALAPPDATA%\pier-dev\wt-pastas`) ·
**Plano:** `docs/plans/2026-11-02-pier-videowall.md`.

Executado pelo controlador no Chrome do PC, via DevTools, contra um motor local em `127.0.0.1:47690`:
- seed pessoal e a chave do PC;
- a porta 7681 está ocupada pelo `netsimd` do emulador;
- as sessões de teste ficaram no ryzen, em `/tmp/loja-bak` e `/tmp`.

Os gestos de arrastar foram feitos assim:
- **mouse:** com a ferramenta `drag` do DevTools;
- **toque e editor:** com `PointerEvent` sintéticos.

## Suítes (Steps 1 a 3)

```
go vet ./...                      (sem saída)
go test ./...                     ok pier/cmd/pier, api, auth, dirs, hosts, registry, sessions, sshuri, sshx, status, store, tmux
go test -tags integration ./internal/itest/ -v
  --- PASS: TestListDirsReal · TestIntegration · TestAttachRealSession
  --- PASS: TestAttachIgnoreSize (15.96s)
  ok   pier/internal/itest  40.091s
npm test                          Test Files 20 passed (20) · Tests 179 passed (179)
npx tsc --noEmit -p .             (sem saída, exit 0)
scripts\build.ps1                 OK: motor/pier.exe
```

### `ignore-size` no tmux de verdade (ryzen 3.4 e vps 3.5a, as mesmas 4 linhas nos dois)

```
(1) cliente normal PTY 100x30: janela 100x30
(2) quadro ignore-size PTY 100x30 com normal anexado: janela 100x30
(2b) quadro ignore-size PTY 60x20 com normal anexado: janela 100x30
(3) só quadro ignore-size PTY 100x30, normal saiu: janela 100x30
```

O plano pedia as linhas `só cliente ignore-size (PTY 60x20)`. Elas mudaram porque o teste foi corrigido na Tarefa 5
para provar o caso real. Tirando o `ignore-size`, o teste falha no passo (2b) nos dois hosts; isso foi conferido
pelo revisor.

## Checagem manual (Step 4)

| # | Resultado |
|---|---|
| 1 | ok: a aba Mural é a primeira, sem ×; 10 presets desenhados (1, 4, 6, 8, 9, 13, 16, 3×2, 4×3, 5×5); "6 quadros"/"4 quadros" conforme o preset |
| 2 | ok com um só host (ryzen): arrastar a sessão do menu → quadro ao vivo, reduzido, com bolinha e "workspace · harness"; arrastar a aba → entra e a aba continua aberta; linhas do menu ficam apagadas (`--muted`). Não testado com vps e mini ao mesmo tempo |
| 3 | ok: troca de lugar; × esvazia. Substituir por sessão nova não foi feito no navegador (é coberto pelos testes de `wall-slots`) |
| 4 | ok: um segundo cliente estreito (500 px, a janela mínima do Chrome) anexado a `pier-e029effb` → janela 58x41. Fechar o mural (0 clientes `ignore-size` no ryzen) e reabrir (16) → janela 58x41 o tempo todo |
| 5 | ok: clique → borda clara; `echo oi-mural` só na sessão clicada. Com o quadro 2 mudando para "Trabalhando", o foco ficou no quadro 1 em todas as amostras e `echo foco-mantido` foi só para ele (correção da Tarefa 10) |
| 6 | ok: duplo clique → painel normal com "← Mural" focado, barra de harness e de teclas; Esc logo depois → mural com foco no quadro; ampliado + foco no terminal + `claude` + Esc → o `claude` recebe o Esc e o ampliado continua. O segundo clique do duplo clique não vaza (correção da Tarefa 12) |
| 7 | ok: recarregar → mesmo mural; matar o motor → 0 clientes de quadro; subir de novo → os 16 reconectam sozinhos. Conexões pendentes ≤ 3 não foram medidas no Network (a fila é coberta pelos testes de `wall-fit`) |
| 8 | ok: 17 shells num 5×5 → 16 ao vivo e 1 "Pausado: o mural mostra até 16 quadros ao vivo. Duplo clique amplia."; barra "25 quadros · 1 pausados"; 16 clientes `ignore-size` no ryzen |
| 9 | ok: Personalizado (detalhes na Tarefa 13): junta, recusa o corte, absorve, Separar, Limpar, 4×3; "Teste" salvo e tracejado; nome repetido → "já existe um layout com esse nome"; persiste ao reiniciar o motor; apagar o layout em uso → volta ao 4 com as mesmas sessões |
| 10 | ok: em 500 px a aba Mural some, e o menu e o terminal ficam como antes; em 1000 px volta |
| 11 | **diverge do plano** (ruling): `exit` num shell que está no mural deixa a sessão "interrompida", porque o registro guarda a sessão encerrada para Reabrir. O quadro mostra "Interrompida." com "Reabrir…"; no ampliado, aparece o diálogo "Sessão interrompida". O quadro não esvazia sozinho |
| 12 | ok: só as variáveis de cor existentes; nada de neon |
| 13 | ok: APK genérico de debug no `84645d2`, no emulador `pier_api34`. Fechado (1080×2400) e simulando o Fold aberto (`wm size 1812x2176`, densidade 280): **sem aba Mural**; o menu de pastas e o resto como antes. "sem conexão: auth" é esperado, porque a chave do emulador não está autorizada |

## Observação não reproduzida

Logo depois de reiniciar o motor com 16 quadros reconectando, aconteceu o seguinte:
- 17 chamadas seguidas de `POST …/sessions/{sid}/end` devolveram 204 **só uma vez**, e os códigos das outras não
  foram guardados.
- Minutos depois, as mesmas chamadas deram 204 todas.
- Um teste novo com 4 sessões encerradas em sequência também deu 4×204.

A suspeita é o SSH do pool ocupado com as reconexões dos quadros, mas não foi comprovada.

## Limpeza
- Todas as sessões de teste foram encerradas pelo app ou pela API. No ryzen: 0 sessões, registro com `version 1`, sem
  `kill-server`.
- O mural local voltou ao preset 4, vazio.
