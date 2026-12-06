# Plano 2 — verificação do APK (emulador)

**Data:** 2026-11-01 · **Emulador:** AVD `pier_api34` (Android 14, x86_64, Google APIs) ·
**APK:** debug para os testes; release assinado (não depurável) para o Fold.
Executado pelo controlador (Task 4) e pelos implementadores nas rodadas de correção.

## Resultados

| Verificação | Resultado |
|---|---|
| Motor sobe dentro do app | logcat `PierMotor`: `pier escutando em http://127.0.0.1:47681` |
| Token por execução | aceito; `location.hash` limpo (sem `#t=` na URL); 43 caracteres |
| Chave do aparelho | `GET /api/pubkey` → `ssh-ed25519 … pier-sdk_gphone64_x86_64`; a privada fica só no `filesDir` |
| **Critério 1: sem a VPS** | dentro do app, teste do alias ryzen → `hostkey-unknown SHA256:<impressão digital>` (a ed25519 correta do ryzen) → confiar → `ok usuario`; conexão direta do emulador pela tailnet do PC |
| Terminal | `+` → `shell` pela tela; `echo APK-DIRETO-OK; hostname` → `APK-DIRETO-OK` / `maquina` |
| **Critério 2: matar e reabrir** | `am force-stop` (0 motores vivos) → reabrir → mesma aba, mesma sessão, saída intacta em **2,46 s** |
| Android mata em segundo plano | `HOME` + `am kill` → app e motor somem → reabrir → um único motor em 47681 |
| Fold dobrar e desdobrar (simulado) | `wm size 1812x2176` e `904x2316`: a WebView não recarregou (marcador JS mantido), mesmo PID do motor, layout de 691 → 345 px |
| `confirm()` na WebView | diálogo abre e retorna `true` (havia um bug crítico: sem `WebChromeClient`, todo `confirm()` era negado) |
| Motor morto com o app vivo | o vigia religa o motor em 47681 e recarrega a página sem pedir token |
| Motor congelado (`SIGSTOP`) | a checagem de 2 s declara o motor morto, mata, espera e religa em 47681; abas (localStorage) mantidas |
| Importar configuração | `dist/pier-config-celular.json` → 204; aliases `vps`, `ryzen`, `mini` e 3 workspaces |
| Limpeza | a chave de teste do emulador foi removida do ryzen (`authorized_keys` idêntico ao backup de antes do teste) |

## O que só o Fold confirma

- Margens do Android 15+ (barra de status e teclado não cobrindo o terminal).
- Dobrar e desdobrar de verdade.
- Regras de transferência entre aparelhos da Samsung.
- Critério 7: `Ctrl`+`C`, `Esc` e setas com o teclado do Fold, aberto e fechado.
