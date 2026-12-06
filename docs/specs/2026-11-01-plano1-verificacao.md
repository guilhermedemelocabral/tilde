# Verificação do Plano 1 no PC

Data: 2026-11-01. Branch `pier-app`. Build: `scripts/build.ps1` → `motor/pier.exe`, reconstruído no commit `76bd0f4` (R39: `seenAt`, snapshot em `sh -c`, uma captura por sessão). Alvo: ryzen (`usuario@100.64.0.2`) e vps (`root@100.64.0.1`).

Evidência bruta: `docs/specs/evidence/plano1/` (arquivos `r2-*` são desta rodada). Trechos do controlador, verbatim: apêndice no fim.

## 1. Suites

Rodadas sobre o commit `76bd0f4` (árvore atual).

**Go (`cd motor; go test ./...`)**: todos `ok`. Últimas linhas:

```
ok  	pier/internal/sessions	5.372s
ok  	pier/internal/sshuri	(cached)
ok  	pier/internal/sshx	(cached)
ok  	pier/internal/status	(cached)
ok  	pier/internal/store	(cached)
ok  	pier/internal/tmux	(cached)
?   	pier/internal/web	[no test files]
```

**Integração (`PIER_IT_TARGETS=... go test -tags integration ./internal/itest/ -v`)**: PASS nos dois hosts. Últimas linhas:

```
--- PASS: TestAttachRealSession (4.08s)
    --- PASS: TestAttachRealSession/100.64.0.2:22 (0.46s)
    --- PASS: TestAttachRealSession/100.64.0.1:22 (2.42s)
PASS
ok  	pier/internal/itest	16.061s
```

**UI (`npm --prefix ui test`)**:

```
 Test Files  11 passed (11)
      Tests  74 passed (74)
```

## 2. Critério 10 remedido na cadência da interface

Método, como a interface funciona:

- `GET /api/sessions` a cada 2,0 s, uma por consulta, sem outras consultas à API durante a rodada. Assim o motor só calcula o checksum da tela na cadência da interface.
- Em paralelo, no ryzen, `tmux -L pier capture-pane -p -t pier-<id> | md5sum` a cada 0,5 s. Esse é o verdadeiro momento de parada, com resolução de 0,5 s.
- Prompt do brief enviado depois que a CLI ficou pronta. Pasta descartável `/tmp/pier-calib3`. Trust de pasta aceito. Nenhum login ou credencial.
- Estados e tempos da API no relógio do PC. Os instantes da API são os de envio da requisição, não os de chegada da resposta. Tela no relógio do ryzen, convertida com o deslocamento medido (abaixo).

**Deslocamento de relógio (PC − ryzen)**: medido com `ssh ryzen 'date +%s.%N'`, cinco sondas antes e cinco depois de cada rodada; usa-se a sonda de menor latência de ida e volta (RTT), com o ponto médio como instante do ryzen. Para `claude`: −0,473 s (antes) e −0,471 s (depois). Para `agy`: −0,465 s e −0,477 s. Incerteza: metade do RTT da melhor sonda (±0,120 s e ±0,123 s), mais metade da deriva entre antes e depois. Isso assume latência simétrica; não há referência externa (NTP) medida neste PC. Dados brutos: `r2-claude-offset-pre.txt`, `r2-claude-offset-post.txt`, `r2-agy-offset-pre.txt`, `r2-agy-offset-post.txt`.

| CLI | Trabalhando (API) | Parada verdadeira (tela, 0,5 s) | Primeiro `waiting` na API (2 s) | Atraso parada → `waiting` | Ocioso após `waiting` | Arquivos |
|---|---|---|---|---|---|---|
| `claude` 2.1.309 | não medido nesta rodada | entre 186,54 e 187,05 s (PC) | 190,53 s | **3,5 a 4,0 s** | 27 consultas, todas `waiting`, por 52,0 s | `r2-claude-api.txt`, `r2-claude-pane.txt` |
| `agy` 1.4.12 | não medido nesta rodada | entre 339,07 e 339,57 s (PC) | 341,81 s | **2,2 a 2,7 s** | 16 consultas, todas `waiting`, por 30,0 s (a tela ficou parada desde a parada verdadeira) | `r2-agy-api.txt`, `r2-agy-pane.txt` |

Leitura da tabela:

- Atraso = primeiro `waiting` na API − parada verdadeira. Os limites da tabela vêm só do intervalo de 0,5 s da amostragem da tela. Com a incerteza do relógio (±0,120 s no `claude`, ±0,123 s no `agy`), os limites completos são 3,4 a 4,1 s (`claude`) e 2,1 a 2,9 s (`agy`).
- Os dois atrasos ficam dentro do limite de 5 s, já contando a cadência de 2 s da interface.
- Durante o trabalho houve 84 mudanças de tela em `claude` e 131 em `agy`, com intervalos de 2 s na consulta. Depois da parada, a tela não mudou mais nas duas rodadas (`changes after last = 0`).
- `agy` ocioso: com a tela parada, a API ficou `waiting` nas 16 consultas seguintes, sem voltar a `working`. Isso confirma que o defeito anterior (redesenho ocioso contado como trabalho) foi corrigido pelo 89c0c24 e mantido pelo R39.

**Pulso do ícone**: a animação foi vista no lançador `tick` (controlador, Task 10, linha 177, citada no apêndice: "icons 'Trabalhando' with class pulse"), não numa sessão `claude`.

**Grok**: não remedido nesta rodada. A captura de API depois do 89c0c24 (`grok-api-state.txt`) não substitui a medição na cadência da interface. A última medição de atraso (rodada 1, antes do 89c0c24 e com amostragem de 1 s) deu `waiting` 2,5 s depois da parada.

**Verdito do critério 10: Sim** para `claude` e `agy` na cadência da interface (atraso máximo 4,0 s na tabela e 4,1 s com a incerteza do relógio; limite 5 s). O critério fala do `claude`; `grok` fica como pendência de medição, não como falha.

Descartada: uma primeira tentativa de `claude` nesta rodada não gravou a amostra de tela (erro de envio do script no ryzen). Foi refeita do zero com a mesma configuração; os arquivos `r2-claude-*` são só da rodada válida.

## 3. Decisão sobre `WorkingWindow`

**Sem alteração** (`WorkingWindow = 3 * time.Second`). Regra do brief: ajustar só se a maior distância passar de 3 s. Na rodada 2, a maior distância entre duas mudanças de tela durante o trabalho foi de no máximo 1,01 s (`claude`) e 0,51 s (`agy`), com amostragem de 0,5 s. Os atrasos medidos (2,2 a 4,0 s na tabela) cabem na regra atual. Nenhum intervalo passa de 3 s, então `status.go` e a tabela de testes não mudaram.

## 4. Critérios da spec (seção 15)

Evidência do controlador (navegador real, Tasks 9–11): trechos verbatim no apêndice (`progress.md`, linhas 154, 177, 190, 204 e 210).

| # | Como verificado | O que se viu | Veredito |
|---|---|---|---|
| 3 | Segundo motor (`:7682`, dados próprios, mesmo alias e pasta), rodada 1 | Motor B listou as 2 sessões criadas no A, na mesma ordem. Anexar pelo segundo cliente **não foi testado** | Parcial. Anexar pelo iPad e pela VPS: Plano 3 |
| 4 | Move e arquivar entre os dois motores, rodada 1 | Move A→B: 1,06 s. Arquivar B→A: 0,03 s. Move B→A: 0,06 s. Limite 4 s. Medido antes do 89c0c24; **não reexecutado**. Verificado pela API, não pela interface | Sim (rodada 1); remedir se for exigido |
| 5 | Controlador, Task 9 (L154) | Alias: 4 cliques depois de ⚙. Workspace: 4 toques | Sim |
| 7 | Controlador, Task 11 (L190, L204) | Ctrl armado + `c` enviou `^C` e interrompeu um ``sleep 30`` **numa shell**, não no `claude`. `Esc`, setas e Fold: não verificados | Parcial. Fold e Esc/setas: Plano 2 |
| 9 | Controlador, Task 11 (L190) | ~590 KB de saída em 261 ms, sem travar | Sim |
| 10 | Seção 2 (cadência de 2 s, `claude` e `agy`); pulso: controlador, Task 10 (L177), lançador `tick` | Atraso parada → `waiting`: `claude` 3,5 a 4,0 s; `agy` 2,2 a 2,7 s. Ocioso do `agy` fica `waiting` por 30,0 s | Sim |
| 11 | Controlador, Task 10 (L177) | Arquivar tirou a sessão do tmux, mostrou "Arquivadas (1)" e Reabrir voltou a `working` (L177). **Não verificado:** o comando de retomada (`claude --continue`, por exemplo) ao reabrir; "mesma pasta" na interface; "Arquivadas nos dois clientes" na interface (a visibilidade entre os dois motores foi vista só pela API, critério 4) | Parcial |
| 12 | Controlador, Task 10 (L177) e Task 11 (L190, L204) | `kill-session` externo → "Interrompida" em ~4,5 s, e o diálogo Reabrir/Arquivar/Cancelar abre (L177). **Não há evidência de que Reabrir funcionou** a partir de Interrompida. Motor reiniciado: o terminal reconectou (L190). Conexão SSH perdida (porta do alias forçada para uma porta fechada): o terminal mostrou erro e reanexou sozinho (L204). **Reinício real (servidor tmux e socket sumidos) não exercitado.** `kill-server` não foi rodado, porque derrubaria todas as sessões do servidor tmux `pier` no ryzen, não só as de teste | Parcial |
| 14 | PC: suites (seção 1), calibração e critérios acima | Emulador Android não rodado | Parcial. Emulador: Plano 2 |

Critérios de outros planos:

| # | Critério | Plano |
|---|---|---|
| 1 | APK no Fold abre `claude` com a VPS desligada | Plano 2 (APK) |
| 2 | Matar o app pelos recentes e reabrir devolve a aba | Plano 2 (APK) |
| 6 | Editor: salvar, `git diff`, conflito | Plano 4 (Editor) |
| 8 | Web no iPad com token, cumpre 3, 4 e 6 | Plano 3 (Web na VPS) |
| 13 | Voz (`agy`, ditado do Pier) | Plano 5 (Voz) |

## 5. Achados

1. **`agy` ocioso ficava `working` para sempre** pela regra antiga (redesenho de quadros iguais, a cada ~2 s). Corrigido pelo 89c0c24 e confirmado na rodada 2: `waiting` por 30,0 s. A tela ociosa é idêntica entre duas capturas separadas por 2 s (L210 e `r2-agy-pane.txt`).
2. **Mover sessão fora da lista** devolvia código `internal`. Corrigido pelo 89c0c24 ("movimento impossível é erro do cliente"). Não reexercitado ao vivo.
3. **PATH**: `claude`, `agy` e `grok` estão no PATH de uma shell do tmux no ryzen **e** na vps (L210, testado com um socket `-L piertest` separado). Os lançadores padrão (pelo nome, sem caminho) funcionam; a rodada 2 os usou assim. Um `ssh ryzen '…'` avulso, sem login, não tem esse PATH; isso só importa para comandos fora do Pier.
4. **Confirmação de trust**: `claude`, `agy` e `grok` gravam a aceitação de `/tmp/pier-calib*` na própria configuração no ryzen. As pastas foram apagadas; as entradas de configuração ficaram.

## Apêndice: trechos do controlador (verbatim)

Fonte: `.superpowers/sdd/2026-11-01-pier-plano-1/progress.md` (pasta ignorada pelo git).

- **L154 (Task 9)**: `Task 9: controller browser flow vs real ryzen (headless Chrome/CDP, 400x800): alias ssh://usuario@100.64.0.2 → Testar → "Servidor novo" + fingerprint → Confiar → "Conectou como usuario" → Salvar = 4 clicks after ⚙ (criterion 5 counts ⚙ as navigation); workspace: + → select → Pasta → Salvar = 4 taps; bad dir shows "pasta não existe em ryzen: …" under Pasta; good dir saved (label usuario).`
- **L177 (Task 10)**: `Task 10: controller browser flow vs real ryzen (headless Chrome/CDP, 1000x800): TOFU now shows ed25519 SHA256:<impressão digital> (R28 confirmed live); workspace + → picker → "tick" launcher → tmux pier-… created, tab "pier-ui-test · tick", icons "Trabalhando" with class pulse; session ⋯ Arquivar → tmux gone, registry archived:true, tab removed, "Arquivadas (1)"; Reabrir → working again; external kill-session → "Interrompida" (↻) within ~4.5 s; tap interrupted → dialog Reabrir/Arquivar/Cancelar; top + (single ws) → launcher picker; shell → "No shell"; ⋯ Subir reorders (shell above tick); footer "Encerrar sessão: pier-ui-test · shell" confirm text exact → ended, tab removed. Test data cleaned on ryzen.`
- **L178 (Task 10, revisão)**: `Task 10: review → Needs fixes: Important stale in-flight poll prunes a just-opened tab; Important tab strip rebuilt every 2 s (lost taps, focus, pulse restarts, localStorage writes); Important footer action errors hidden by next poll / under sidebar`
- **L190 (Task 11)**: ``Task 11: controller browser flow vs real ryzen shell (headless Chrome/CDP): tab restored from pier.ui → attached, prompt in /tmp/pier-ui-test, #empty hidden, keybar shows all 16 keys; typing works (stty size 24 91 matched 746x384 px); keybar Ctrl armed→c sent ^C, interrupted `sleep 30`, Ctrl disarmed; `seq 1 100000; echo SEQDONE` (~590 KB) completed in 261 ms, rAF 0.2 ms (no freeze); motor killed + restarted → terminal reconnected and accepted input on first try; page reload → tab restored and attached. Not verified: touch-drag scroll (needs touch device/emulator → Plan 2), Ctrl+= font size. Visual nit: thin bar under the terminal (xterm viewport scrollbar) at the bottom edge.``
- **L204 (Task 11, revisão)**: ``Task 11: controller browser check of 1ea0035 (headless Chrome/CDP, ryzen): no startup exceptions, xterm mounted and attached; keybar Ctrl via pointerdown+pointerup armed → c → ^C interrupted `sleep 30`; pointerdown+pointercancel on "|" sent nothing; thin bar under terminal gone (screenshot t11c.png); alias port forced to 2 → terminal shows "Sem conexão com ryzen: sem conexão: refused", sidebar shows error, tab kept; port restored → tab reattached automatically within ~9 s. Nits: duplicated "sem conexão" wording; offline tab label falls back to "sessão".``
- **L210 (controlador, pós-Task 11)**: `Controller evidence: idle agy pane captured twice 2 s apart → identical content (diff empty) while window_activity advanced (1793573472→…474): agy redraws identical frames. Also: claude/agy/grok ARE on PATH inside a tmux shell on ryzen and vps (checked with a separate -L piertest socket), so default launchers work.`
