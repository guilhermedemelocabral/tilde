# Pastas e harness depois — verificação (PC e emulador)

**Data:** 2026-11-02 · **Branch:** `pier-pastas` (worktree `%LOCALAPPDATA%\pier-dev\wt-pastas`) ·
**Plano:** `docs/plans/2026-11-02-pier-pastas-e-harness.md`.

Executado pelo controlador:
- **PC:** Chrome via DevTools contra um motor local em `127.0.0.1:47690`, com o seed pessoal e a chave do PC. A
  porta 7681 do PC está ocupada pelo `netsimd` do emulador.
- **Emulador:** AVD `pier_api34`, com o APK genérico de debug.

## Suítes (Steps 1 a 4)

```
go vet ./...                      (sem saída)
go test ./...                     ok pier/cmd/pier, api, auth, dirs, hosts, registry, sessions, sshuri, sshx, status, store, tmux
go test -tags integration ./internal/itest/ -v
  --- PASS: TestListDirsReal (3.69s)
  --- PASS: TestIntegration (16.26s)
  --- PASS: TestAttachRealSession (3.81s)
  ok   pier/internal/itest  24.303s
npm test                          Test Files 15 passed (15) · Tests 123 passed (123)
npx tsc --noEmit -p .             (sem saída, exit 0)
scripts\build.ps1                 OK: motor/pier.exe
```

**A primeira execução da integração falhou**: o VPS derrubou a conexão no handshake.
- **Causa:** o OpenSSH 10 do VPS tem `PerSourcePenalties authfail:5` e estava punindo o IP do PC
  (`drop connection … penalty: failed authentication`).
- **De onde vinham as falhas:** o APK pessoal de teste, aberto no emulador, tentava a cada 2 s entrar com a chave do
  Fold, que só é aceita a partir do IP do Fold (`from=`).
- **Solução:** com o app parado (`am force-stop`), a punição expirou e a integração passou.
- **Lição:** não deixar o APK pessoal aberto no emulador.

## Resultados (Steps 5 e 6)

| Verificação | Resultado |
|---|---|
| Abrir pasta (`+` do menu) | "Máquina" = primeiro alias (vps → `/root`); "Mostrar ocultas (49)"; trocar para ryzen → `/home/usuario` |
| Erros do navegador | `/root` no ryzen → "sem permissão para abrir /root em ryzen"; `/etc/hostname` → "não é uma pasta: /etc/hostname"; `/nao/existe` → "pasta não encontrada em ryzen: /nao/existe"; a lista anterior fica |
| Respostas fora de ordem | 3 cliques seguidos em pastas → vale o último (`/tmp/loja-bak`) |
| "Abrir esta pasta" | crava "loja-bak" no menu; abrir a mesma de novo não duplica |
| "Abrir esta pasta" com caminho editado | travado enquanto carrega e enquanto o campo difere da lista; liberado quando volta a bater (correção da Task 5) |
| Tocar na pasta | abre shell em `/tmp/loja-bak` (`pwd` confere), sem lista de harness |
| Tocar de novo | foca a mesma aba; o menu continua com uma sessão |
| `+` da pasta | sessão nova "shell 2", em aba nova |
| `+` do topo | "Novo terminal" lista as pastas e "Abrir outra pasta…"; o navegador crava `/tmp` e já abre "tmp · shell" |
| 400 px (janela mínima do Chrome = 500 px) | tocar na pasta fecha o menu; um terminal só; foca a sessão mais recente |
| Barra de harness | `claude`, `agy`, `grok`; `shell` não aparece |
| Tocar em `claude` | roda no mesmo terminal; a aba vira "loja-bak · claude"; `sessions.json` do ryzen tem `version 1`, `label claude`, `cmd claude`, `resume "claude --continue"` |
| Harness com programa rodando | `agy` com o claude aberto → confirmação "Há um programa rodando…"; Cancelar → nada enviado pelo WebSocket |
| Toque duplo rápido (correção da Task 7) | 1º toque envia 8 bytes (`\x15claude\r`); 2º pede confirmação; Cancelar → nada enviado |
| Sair do harness | volta ao prompt na mesma pasta |
| Arquivar e Reabrir | "Arquivadas (1)" → Reabrir → o tmux mostra `claude --continue` |
| Visual | só as variáveis de cor existentes; nada de neon |
| Emulador: alias | `ryzen` testado → `hostkey-unknown SHA256:<impressão digital>` (a ed25519 correta) → confiar → `ok` |
| Emulador: fluxo | `+` do menu → navegador no ryzen → "animacoes" cravada → tocar → shell em `~/animacoes` com a barra `claude · agy · grok` → `claude` → Claude Code abre e a aba vira "animacoes · claude" |
| Emulador: layout | o menu abre por cima do terminal; um terminal por vez; "Encerrar sessão" encerra o claude |
| Dois clientes (critério 15.16) | segunda janela isolada (outro contexto do navegador, sem o localStorage da primeira) mostra a mesma sessão como "grok" depois de escolher o harness na primeira |
| Correção final: teclado no celular | emulador: o navegador de pastas abre sem o teclado; o foco vai para o título (`55b3874`) |
| Limpeza | as sessões de teste foram encerradas pelo app (ryzen: 0 sessões, registro `version 1`, sem `kill-server`). A chave do emulador saiu do ryzen e o `authorized_keys` ficou idêntico ao backup (`.bak-pier-emu-20261102`); a linha `pier-celular` continua |

## Achado para a revisão final (corrigido em `55b3874`)

- **No celular, o navegador de pastas abre com o campo de caminho focado**, e o teclado sobe cobrindo a lista de
  pastas. Foi visto no emulador, a 1080×2400. No toque, o campo não deveria receber foco automático.
