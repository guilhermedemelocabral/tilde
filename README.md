# Tilde

Tilde é um terminal para programar nas suas próprias máquinas, pelo navegador ou pelo celular. Ele entra
nas máquinas por SSH, abre cada tarefa numa sessão do tmux de lá e mostra tudo numa tela só, com abas e um
menu de pastas e tarefas. A sessão fica na máquina: fechar a aba ou perder a rede não encerra o que estava
rodando.

O nome antigo do projeto era Pier. O binário, a unidade do systemd e as pastas de dados ainda se chamam
`pier`.

## As três partes

- `motor/`: o motor, em Go. É um binário só (`pier`), que serve a API e a tela por HTTP, guarda o cadastro
  (máquinas, pastas, tokens) e fala com as máquinas por SSH.
- `ui/`: a tela web, em TypeScript com xterm.js. O build embute a tela dentro do motor.
- `android/`: o aplicativo Android. É uma WebView com o motor embutido, que roda no próprio aparelho.

Em `scripts/` ficam os roteiros de build e de publicação (PowerShell), em `deploy/` a unidade do systemd e em
`docs/specs/` as decisões de projeto e os registros de verificação.

Os registros em `docs/specs/` vêm do repositório de trabalho. Endereços, usuários, nomes de máquina,
impressões digitais e nomes de projeto foram trocados por valores de exemplo, então as saídas de comando
mostram esses valores; as medidas e os resultados são os originais. Os planos e as evidências brutas que eles
citam (`docs/plans/`, `docs/specs/evidence/`) não acompanham este pacote.

## O que foi conferido

Rodado nesta versão, no Windows 11: os comandos de "Testar" e de "Compilar", os dois comandos de "Rodar na sua
máquina" (com `/api/health` e a API respondendo ao token), `pier token list`, o `deploy-vps.ps1` com
`-ValidateOnly` e, do APK, o `build-apk.ps1 -Release -Perfil generico -NewKeystore` de ponta a ponta (criou a
chave, gerou o `dist\Pier.apk` assinado e passou na conferência de segredos do roteiro e no `apksigner`) e, à
mão, o `assembleGenericoDebug` do Gradle.

Escrito pela leitura do código, sem rodar nesta versão: os passos na tela (colar o token, "Adicionar
máquina"), `pier token revoke`, a publicação de verdade num servidor, o `build-apk.ps1` sem `-Release`, o
`-Release` com a chave já criada, o perfil `pessoal` e a instalação do APK num aparelho.

## Requisitos

As versões abaixo são as do PC em que os comandos foram rodados:

- Go: o `motor/go.mod` pede a versão 1.27.0. Um Go mais antigo baixa essa versão sozinho (conferido com o
  1.22.4 instalado e `GOTOOLCHAIN=auto`, que é o padrão).
- Node.js 24.12.0 e npm 11.6.2.
- PowerShell 7 para os roteiros de `scripts/` (o `deploy-vps.ps1` exige 7.2 ou mais novo).
- Para o APK: o Android Studio, porque o roteiro usa o Java dele em
  `C:\Program Files\Android\Android Studio\jbr`, e o SDK do Android em `%LOCALAPPDATA%\Android\Sdk`, com a
  plataforma 35. Para `-Release`, também o build-tools 36.1.0 do SDK: o roteiro usa o `apksigner` dele para
  conferir a assinatura.
- Em cada máquina que você vai abrir: acesso por SSH com chave e o `tmux` instalado.

## Testar

```powershell
npm --prefix ui ci
npm --prefix ui test
npm --prefix ui run typecheck
cd motor
go test ./... -count=1
```

## Compilar

```powershell
scripts\build.ps1
```

O roteiro gera a tela, embute em `motor/internal/web/dist` e compila `motor\pier.exe`.

## Rodar na sua máquina

```powershell
motor\pier.exe token mint pc --data "$env:USERPROFILE\tilde-dados"
motor\pier.exe serve --listen 127.0.0.1:7681 --data "$env:USERPROFILE\tilde-dados" --key "$env:USERPROFILE\tilde-dados\id_ed25519" --gen-key
```

A pasta de `--data` guarda a chave SSH privada, o cadastro das máquinas e o registro dos tokens. Deixe-a
dentro do seu perfil de usuário, como no exemplo. No Windows, uma pasta criada na raiz do `C:` herda leitura
e alteração para as outras contas do PC, e o motor não muda as permissões da pasta.

1. O primeiro comando cria um token com o rótulo `pc` e o imprime. Guarde: ele só aparece nessa hora.
2. O segundo sobe o motor. Com `--gen-key`, ele cria a chave SSH se ela ainda não existir e mostra a chave
   pública na tela, para você autorizar nas máquinas.
3. Abra `http://127.0.0.1:7681` e cole o token.
4. Na engrenagem, use "Adicionar máquina" e copie a chave pública para o `~/.ssh/authorized_keys` de cada
   máquina.

Os passos 3 e 4 foram escritos pela leitura do código da tela; não foram refeitos nesta versão.

Sem `--data` e `--key`, o motor usa `~/.pier` e `~/.ssh/id_ed25519`. `pier token list` mostra os tokens e
`pier token revoke <rótulo>` revoga (o `revoke` não foi rodado nesta versão).

O motor fala HTTP puro e a proteção é o token. Deixe-o escutar só em `127.0.0.1` ou no endereço de uma rede
privada, como a Tailscale.

## Publicar num servidor Linux

```powershell
scripts\deploy-vps.ps1 -Listen 100.64.0.1:7681 -Target meu-servidor
```

- `-Listen` é obrigatório: o IPv4 da Tailscale do servidor (faixa `100.64.0.0/10`) e a porta. O roteiro
  recusa endereço de fora dessa faixa.
- `-Target` é o apelido SSH do servidor (padrão `vps`): letras, números, ponto, traço, sublinhado e `@`, sem
  começar com traço.
- `-ValidateOnly` só confere o `-Listen` e o `-Target` e sai, sem tocar no servidor.

Nesta versão só o `-ValidateOnly` foi rodado. O que vem abaixo foi escrito pela leitura do roteiro.

O roteiro compila a tela e o motor para linux/amd64, copia o binário para `/opt/pier/pier`, instala
`deploy/pier.service` com o endereço de `-Listen`, reinicia o serviço e confere `/api/health`. A unidade roda
como root, com os dados em `/var/lib/pier` e a chave em `/root/.ssh/id_ed25519`. Depois, crie o token no
servidor:

```powershell
ssh meu-servidor "/opt/pier/pier token mint pc --data /var/lib/pier"
```

## Gerar o APK

```powershell
scripts\build-apk.ps1 -Perfil generico
```

Nesta versão o roteiro foi rodado de ponta a ponta com `-Release -Perfil generico -NewKeystore`: criou a
chave, gerou o `dist\Pier.apk` e o `apksigner` confirmou a assinatura. O caminho de depuração (sem `-Release`)
foi rodado só à mão, no passo do Gradle (`assembleGenericoDebug`). O `-Release` com a chave já criada, o perfil
`pessoal` e a instalação do APK num aparelho foram escritos pela leitura do código.

- Sem `-Release`, sai um APK de depuração em `%LOCALAPPDATA%\pier-dev\Pier-debug.apk`.
- Com `-Release`, sai `dist\Pier.apk`, assinado com `%USERPROFILE%\.pier\release.jks`. Na primeira vez,
  acrescente `-NewKeystore` para criar a chave, e faça backup dela e do `release.properties`: sem os dois,
  quem já instalou não consegue atualizar por cima.
- O pacote é `app.tilde`, para Android com API 26 ou mais nova, com o motor embutido para `arm64-v8a` e
  `x86_64`.
- O perfil `generico` sai vazio: sem máquinas, sem chave e sem token. Quem instala cadastra as próprias
  máquinas. O perfil `pessoal` é para uso próprio: embute um cadastro inicial
  (`%USERPROFILE%\.pier\seed-pessoal.json`) e uma chave SSH (`%USERPROFILE%\.pier\fold\id_ed25519`), e o APK
  dele não é para distribuir.

O APK genérico de cada versão fica na página de Releases do repositório, assinado com o certificado de
impressão digital SHA-256 `c974ff4b033f878e6df9c0d35a6c3437b309bfba9f1ee306a101b78afa834b8e`.

## Licença

MIT. O texto está em [`LICENSE`](LICENSE), na raiz do pacote. Os avisos e as licenças do código de terceiros
que vai embutido no binário e no APK estão em [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
