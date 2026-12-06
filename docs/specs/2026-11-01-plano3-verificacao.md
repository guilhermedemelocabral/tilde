# Plano 3 — verificação da web na VPS

**Data:** 2026-11-01 · **Build:** branch `pier-vps` em `d1fdddd`, código do motor e da tela
de `master` (`ef766ab`) · **Executado pelo controlador** (autorizado: "Siga tudo, até termos algo
funcional").

## Deploy

| Passo | Resultado |
|---|---|
| `scripts/deploy-vps.ps1` | Tela compilada, motor linux/amd64 cruzado, unidade instalada; saída final `Pier no ar: http://100.64.0.1:7681` |
| `systemctl is-active / is-enabled pier` | `active` / `enabled` |
| Socket | `LISTEN 100.64.0.1:7681 … users:(("pier",…))`: só no IP da Tailscale |
| Permissões | `700 /var/lib/pier`, `600 /var/lib/pier/state.json` |
| IP público `203.0.113.10:7681` | sem resposta (curl 000), ou seja, não exposto |
| `GET /api/health` | `{"ok":true}` |
| `GET /api/sessions` sem token | 401 |

## Tokens

`pier token mint` criou `pc`, `fold` e `ipad` em `/var/lib/pier`. Os tokens foram entregues ao
dono fora deste documento e podem ser revogados com
`ssh vps "/opt/pier/pier token revoke <label> --data /var/lib/pier"`.

## Configuração inicial (via API, token `pc`)

| Alias | Destino | Host key confiada (TOFU) | Checagem independente do PC (`ssh-keyscan -t ed25519`) |
|---|---|---|---|
| vps | `root@127.0.0.1:22` | `SHA256:<impressão digital>` | igual (100.64.0.1) |
| ryzen | `usuario@100.64.0.2:22` | `SHA256:<impressão digital>` | igual (Plano 1) |
| mini | `usuario@100.64.0.3:22` | `SHA256:<impressão digital>` | igual |

Workspaces: `vps` → `/root`, `ryzen` → `/home/usuario`, `mini` → `/home/usuario`.
`GET /api/sessions`: os três `ok`, sem erro.

## Uso real pelo navegador (Chrome headless no PC, pela tailnet)

1. Abriu `http://100.64.0.1:7681`, aceitou o token `pc` e listou os 3 workspaces.
2. `+` em ryzen → `shell`. Abriu a aba `ryzen · shell` com o prompt `usuario@maquina:~$`.
3. Digitou `echo PIER-VPS-OK; hostname`, e a saída foi `PIER-VPS-OK` / `maquina`.
4. Sessão encerrada pela API (204). `tmux -L pier ls` ficou vazio no ryzen e na vps.

## Reinício do serviço

`systemctl restart pier` deixou o health de volta em **2 s** e o serviço `active`.

## Critérios da spec

| Critério | Situação |
|---|---|
| 8: web no iPad com token, cumprindo 3, 4 e 6 | **Parcial.** A web no ar pela tailnet foi verificada do PC. Falta o dono abrir no iPad e no Fold. O 6 (editor) é do Plano 4. |
| Review Focus 1: boot antes da Tailscale | Coberto por `Restart=always`/`RestartSec=3` e `After=tailscaled.service` (a unidade existe na VPS). Não testado com reboot real. |
| Review Focus 2: deploy repetido | Binário trocado com `.new` + `mv` e `.prev` guardado; `/var/lib/pier` nunca é apagado. |
| Review Focus 3: porta ocupada | O script aborta com mensagem antes de instalar (testado por simulação na revisão). |
