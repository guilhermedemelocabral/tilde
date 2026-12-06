# Tilde: menu em árvore, tarefas com título, presets de agentes e temas — design

**Data:** 2026-11-02 · **Base:** `master` em `d41c294` (pastas, harness e Mural já mesclados).
**Origem:** conversa com o dono em 2026-11-02, testando a web nova no PC.
**Specs anteriores que continuam valendo:** `docs/specs/2026-11-01-pier-app-design.md` e o design das pastas
(`docs/specs/2026-11-02-pastas-verificacao.md`) e do Mural (`docs/specs/2026-11-02-videowall-verificacao.md`).

## 1. Intenção

O dono programa em repositórios remotos rodando agentes de código (claude, agy, grok…) em sessões tmux,
pelo celular (APK), pelo iPad e pelo PC (web). Ao testar a versão nova, ele disse o que importa:

- **O que mais importa é a tarefa que está rodando**, não o agente. "O agente de código que tá rodando é
  o que menos importa." Cada tarefa precisa de um título que diga o que ela faz e de uma marca de "em
  andamento ou não".
- **O menu tem de seguir a hierarquia máquina > workspace (pasta) > tarefas**, tudo abrindo e fechando,
  e funcionar "como um kanban": dá para arrastar e reorganizar.
- **O + de cada máquina escolhe a pasta**, não abre um shell direto. O + do topo também escolhe a pasta.
- **O nome "Pier" sai.** O nome novo é **Tilde** (`~`): remete a código e a minimalismo.
- **Mais agentes**: os presets atuais (claude, agy, grok) são os que ele usa; os outros agentes também
  devem estar lá, com base na documentação oficial.
- **Três temas**: Claro (cores vibrantes), Escuro (o atual) e Dark (preto puro, para tela OLED).

Sucesso: ele abre o Tilde, vê as máquinas, as pastas e as tarefas com títulos que dizem o que cada uma
faz, sabe de relance quais estão em andamento, e monta o Mural com tarefas de repositórios e agentes
diferentes.

## 2. Objetivos, não-objetivos e antiobjetivos

**Objetivos**
1. Menu lateral em árvore: máquina > pasta > tarefas, cada nível abre e fecha.
2. Reordenar arrastando, nos três níveis.
3. Tarefa com título automático (vindo do próprio agente), renomeável à mão, e com marca de estado.
4. Presets para todos os agentes confirmados na documentação; a barra mostra os instalados na máquina.
5. Três temas, escolhidos em ⚙.
6. Nome visível "Tilde" em todo lugar que o dono vê.

**Não-objetivos (ficam para depois)**
- Títulos gerados por um modelo, atrás de um gateway do dono. O dono aceitou adiar: "podemos deixar
  isso pra uma próxima versão se for complicar". Quando vier, a chave do gateway fica **nas máquinas
  dele** (vps, ryzen, mini), nunca no APK.
- Modelo rodando na CPU do celular para gerar título. Desnecessário: o próprio agente já dá o título.
- Outros agrupamentos além de máquina > pasta (por estado, por agente…). O dono pediu "no mínimo"
  máquina e workspace; o desenho não deve impedir agrupamentos futuros.
- Mover uma tarefa para outra pasta ou outra máquina. O terminal roda naquela pasta; mover não faz
  sentido.

**Antiobjetivos (seria fracasso mesmo funcionando)**
- O agente ganhar mais destaque que a tarefa na linha do menu.
- O + de uma máquina abrir um shell sem perguntar a pasta.
- Um tema com neon, brilho ou ciano/verde/rosa saturado. "Vibrante" no Claro quer dizer cores vivas e
  limpas, não neon (regra global do dono: nada de neon).
- Renomear qualquer coisa interna e derrubar sessões rodando ou impedir o APK de atualizar por cima.
- Um título com segredo (token, chave, senha) que apareceu no terminal.

## 3. O nome: Tilde

**Muda** (o que o dono vê):
- o `<title>` da web e qualquer texto da interface que diga "Pier";
- o nome do app no Android (`app_name`), nos dois perfis (genérico e pessoal);
- o ícone, se ele tiver texto ou letra "P" (o desenho do ícone fica com o construtor; minimalista, `~`).

**Não muda** (decisão minha, para nada quebrar):
- `applicationId`: nesta rodada ficou como estava, porque mudar exige desinstalar e perde a chave e os
  dados do app. Mudou depois, em 06/12/2026, na limpeza para publicar: passou a `app.tilde` (e
  `app.tilde.pessoal`). O aplicativo de nome novo instala ao lado do antigo, sem os dados dele;
- o servidor tmux `-L pier`, o registro `~/.local/state/pier/sessions.json`, `/opt/pier`, a unidade
  `pier.service`, `/var/lib/pier`, o binário `pier`, os tokens e a porta. As sessões que estão rodando
  continuam;
- os nomes de pastas e pacotes do código. Renomear o repositório é outra conversa.

## 4. Menu lateral em árvore

### 4.1 Níveis

```
WORKSPACES                       +   ← navegador de pastas, escolhendo a máquina
▾ ryzen                          +   ← navegador de pastas já nessa máquina
   ▾ animacoes                   +   ← tarefa nova (shell) nessa pasta
       ● corrige login no deploy        claude
       ◐ revisa testes do motor         grok
   ▸ pier (2)                    +
▸ vps                            +
▸ mini                           +
Arquivadas (1)
```

1. **Máquina** (um por alias cadastrado). Aparece mesmo sem pastas, para o + funcionar. O + abre o
   navegador de pastas com a máquina já escolhida.
2. **Pasta** (workspace = pasta pinada numa máquina). Fica embaixo da máquina dela e é **a mesma em
   todo aparelho** (seção 10): "PC deve carregar a mesma lista de onde eu acessar". Tocar no
   nome da pasta faz o que faz hoje: abre a tarefa mais recente ou, se não houver, uma nova. O + abre
   uma tarefa nova (shell) nessa pasta, e o harness se escolhe depois, na barra (fluxo atual).
3. **Tarefa** (sessão tmux). Título na frente, marca de estado, e o agente pequeno e em cinza no fim.

- Cada máquina e cada pasta abre e fecha (▾/▸). Fechada, a pasta mostra quantas tarefas tem: "pier (2)".
  O que está aberto ou fechado fica salvo no aparelho (como o resto da tela já faz com `localStorage`).
- O + do topo (WORKSPACES) continua abrindo o navegador com a escolha da máquina.
- "Arquivadas" continua no rodapé, como hoje.
- No celular (tela estreita), o menu continua abrindo por cima do terminal; a árvore é a mesma.

### 4.2 Arrastar (o "kanban")

- Arrastar reordena **dentro do mesmo nível**: máquinas entre máquinas, pastas dentro da máquina,
  tarefas dentro da pasta. Soltar em outro nível não faz nada.
- Mouse: arrasto direto. Toque: segurar 400 ms e arrastar (o mesmo gesto que o Mural já usa). Esc cancela.
- A ordem fica salva. Pastas e tarefas já têm ordem na API (`POST …/move` com `delta`); a ordem das
  máquinas é nova.
- Arrastar uma tarefa do menu para o Mural continua funcionando como hoje.
- O desenho do código não deve amarrar a árvore a "máquina > pasta" de um jeito que impeça outros
  agrupamentos depois.

### 4.3 Migração

Os workspaces de hoje no VPS ("vps · vps", "ryzen · ryzen", "mini · mini", cada um na pasta inicial da
máquina) viram a pasta `~` embaixo da máquina certa. Nada é apagado; só muda como aparece.

[2026-11-02, pedidos do dono: "Não tem pra que ficar automaticamente o root também em cada
repositório" e "Não precisa mostrar a pasta raiz. Só precisa mostrar os workspaces em cada máquina"]
A pasta `~` nunca aparece como pasta. Se tiver tarefas (aberta pelo + da máquina, escolhendo a
pasta de início), elas ficam direto embaixo da máquina, no nível das pastas, sem a linha da `~`.
Esconder em vez de apagar: o motor de outro aparelho (o APK) ainda migraria a `~` da lista antiga
dele e ela voltaria. Mover pastas conta as posições entre as do menu; a tela converte o passo para
a lista do motor, que tem a escondida.

## 5. Tarefas: título e estado

### 5.1 Estado

A marca usa os estados que o motor já calcula (`working`, `waiting`, `shell`, `interrupted`, `offline`),
com os ícones de hoje. "Em andamento" (`working`) tem de se destacar de todos os outros de relance.
Decisão minha: manter os cinco estados, porque "esperando você" (`waiting`) é útil, e só deixar o
"em andamento" claramente diferente.

### 5.2 Título automático (versão 1: o próprio agente dá o título)

- Agentes de terminal costumam pôr um título no terminal (sequência OSC 0/2) com um resumo do que estão
  fazendo. O tmux guarda isso em `#{pane_title}`.
  - **Medido em 2026-11-02 no ryzen (tmux 3.4):** um programa que escreve `ESC]2;corrige login no
    deploy ESC\` deixa `pane_title=[corrige login no deploy]`.
  - **Claude Code:** o binário instalado tem `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`, ou seja, ele atualiza o
    título do terminal com base na conversa.
  - **Os outros agentes:** ainda não medidos. O construtor mede cada agente instalado (uma instrução
    curta numa sessão de teste) e registra o resultado no documento de verificação.
- O motor lê o `pane_title` junto com o estado (já faz uma consulta ao tmux por sessão) e guarda o
  título da tarefa no registro da máquina. Assim o celular, o iPad e o PC veem o mesmo título.
- **Títulos que não servem** e devem ser ignorados: o padrão do tmux (o nome da máquina), vazio, igual ao
  nome do agente ou ao comando ("claude", "Claude Code", "bash"…). Símbolos de animação que alguns
  agentes põem na frente do título (spinner, ✳ etc.) são tirados antes de mostrar.
- **Segredo no título:** o que parecer chave, token ou senha não vira título (o título é ignorado).
- **Sem título útil:** a tarefa se chama pelo agente e um número, como hoje ("claude", "shell 2").
- **Renomear à mão:** "Renomear" no menu ⋯ da tarefa. O nome dado à mão vale e o automático para de
  trocá-lo.
- **Quando atualiza:** o automático acompanha o agente enquanto a tarefa estiver rodando (o título do
  agente muda quando o assunto muda).

### 5.3 Registro

- O título e a marca de "nome dado à mão" vão no `sessions.json` da máquina.
- O formato hoje é `version 1`, e um motor que encontra uma versão maior **se recusa a escrever** (para
  não apagar campos que não conhece). Campo novo = versão nova do formato: o construtor decide como
  migrar, e a entrega tem de atualizar **todos os motores juntos**: VPS, APK pessoal, motor local do PC
  e também o APK genérico (ele tem motor próprio). Senão um motor velho fica sem conseguir criar sessões
  numa máquina já migrada. Decisão minha: entrega única. O dono ainda não instalou o APK no Fold, então
  não há janela ruim.

## 6. Presets de agentes

Fonte: levantamento de 2026-11-02 na documentação oficial e no `--help` das máquinas
(`docs/specs/evidence/2026-11-02-agentes-cli.md`). Só entra o que tem comando de iniciar confirmado.

| Agente | iniciar | retomar a última conversa da pasta | instalado em |
|---|---|---|---|
| Claude Code | `claude` | `claude --continue` | vps, mini, ryzen |
| Antigravity CLI | `agy` | `agy --continue` | vps, mini, ryzen |
| Grok Build | `grok` | `grok --continue` | vps, mini, ryzen |
| Codex CLI | `codex` | `codex resume --last` | vps, mini, ryzen |
| Gemini CLI | `gemini` | `gemini --resume latest` | vps, mini |
| OpenCode | `opencode` | `opencode --continue` | mini |
| Cursor CLI | `cursor-agent` | `cursor-agent --continue` | mini, ryzen |
| Kimi Code | `kimi` | `kimi --continue` | vps |
| Cline | `cline` | (não tem; Reabrir inicia uma conversa nova) | vps, mini |
| Command Code | `commandcode --no-auto-update` | `commandcode --no-auto-update --continue` | vps, mini |
| Qwen Code | `qwen` | `qwen --continue` | — |
| Copilot CLI | `copilot` | `copilot --continue` | — |
| Factory Droid | `droid` | `droid --resume` | — |
| Crush | `crush` | `crush --continue` | — |
| Goose | `goose session` | `goose session --resume` | — |
| Kilo Code | `kilo` | `kilo --continue` | — |
| Mistral Vibe | `vibe` | `vibe --continue` | — |
| Auggie | `auggie` | `auggie --continue` | — |
| Pi | `pi` | `pi --continue` | — |
| Kiro CLI | `kiro-cli` | `kiro-cli chat --resume` | — |
| OpenHands | `openhands` | `openhands --resume --last` | — |
| Aider | `aider` | `aider --restore-chat-history` | — |
| Amp | `amp` | (não tem por pasta) | — |

- **A barra de harness mostra só os agentes instalados naquela máquina** (decisão minha: 23 botões
  seriam ruído). O motor descobre o que está instalado com `command -v` no mesmo ambiente do shell da
  sessão tmux. No mini, `codex`, `gemini`, `cline` e `commandcode` só aparecem com o PATH do nvm, então
  o ambiente da descoberta precisa ser o mesmo do shell interativo. A descoberta é guardada por máquina
  e refeita quando o dono pedir em ⚙ (e de tempos em tempos, a critério do construtor).
- **Ordem da barra:** primeiro os três que o dono usa (claude, agy, grok), depois os outros instalados.
- **Lista existente:** os lançadores já cadastrados em `state.json` (inclusive editados à mão) são
  mantidos; os presets novos entram sem apagar nada.
- **Armadilhas conhecidas** (vão como observação no preset, não bloqueiam):
  - Codex `resume --last` pode perguntar qual pasta usar se a pasta salva for diferente.
  - Gemini CLI foi encerrado para contas pessoais gratuitas/Pro/Ultra em 2026-06-18; pode não responder.
  - Command Code se atualiza sozinho ao abrir; por isso `--no-auto-update`.
  - Copilot `--continue` cai na sessão global mais recente quando a pasta não tem nenhuma.
  - OpenCode, Cursor, Droid, Crush, Goose, Auggie, OpenHands, Aider: não está confirmado que retomar é
    por pasta.

## 7. Temas

- **Claro:** menu, barras e diálogos com fundo claro, texto escuro, cores vivas e limpas nos estados e
  destaques. Sem neon. **O terminal continua escuro** (decisão minha; o dono não respondeu): claude, agy
  e grok desenham com cores próprias pensadas para fundo escuro, e num terminal claro parte do texto
  sumiria.
- **Escuro:** o tema de hoje, sem mudança.
- **Dark:** fundo preto puro (`#000`) no terminal, no menu e nas barras, para telas OLED; texto e bordas
  ajustados para continuar legíveis.
- O terminal (xterm) troca a paleta no Escuro e no Dark (preto puro), inclusive no Mural; no Claro
  fica com a paleta do Escuro.
- Escolha em ⚙ (decisão minha), guardada no aparelho; padrão: Escuro. Sem "automático pelo sistema"
  nesta versão (decisão minha).
- Contraste legível (o construtor confere com uma ferramenta de contraste, alvo WCAG AA no texto).

## 8. Mural

- Continua como está. O cabeçalho de cada quadro passa a mostrar o **título da tarefa** em vez de
  "workspace · harness"; o agente pode ir pequeno no fim.
- Arrastar tarefas de máquinas, pastas e agentes diferentes para o mesmo mural continua funcionando.

## 8b. Harness aprendidos

Os presets da seção 6 são só exemplos: o dono vai usar harness novos. "Seria bom se o apk aprendesse e
memorizasse os harness usados."

- Quando um programa que não está na lista fica rodando numa tarefa por mais de 1 minuto, o app pergunta
  **uma vez**: "Guardar `xyz` como harness?". Sim: vira botão na barra, com o comando que foi digitado.
  Não: não pergunta de novo por esse programa. Decisão minha (o dono não respondeu): perguntar evita que
  `vim`, `htop` ou `npm run dev` virem harness sem querer.
- A barra ordena pelos mais usados naquela máquina, depois os presets instalados.
- O que foi aprendido e a contagem de uso ficam **na própria máquina**, então o Fold, o iPad e o PC
  aprendem juntos (seção 10).
- Em ⚙ dá para tirar um harness da barra e cadastrar o comando de retomar dele. Sem esse comando,
  Reabrir começa uma conversa nova.
- Achar o comando: o motor lê a linha de comando do processo em primeiro plano do painel. Programas em
  node aparecem como `node /caminho/codex …`; o nome que vale é o do script, não `node`.

## 9. Onde vale

| | Web (VPS, PC) | APK (Fold) |
|---|---|---|
| Menu em árvore, arrastar | sim | sim (toque longo) |
| Título e estado da tarefa | sim | sim |
| Presets de agentes | sim | sim |
| Temas | sim | sim |
| Nome Tilde | sim | sim |
| Mural | sim | não (como hoje) |

## 10. Mesma lista em todo aparelho (sync)

"PC deve carregar a mesma lista de onde eu acessar. Acho que podemos criar um sync também dessas listas,
especialmente pra mim."

Hoje cada motor (VPS, que serve PC e iPad pela web; APK do Fold; motor local do PC) guarda tudo no
próprio `state.json`, e as tarefas ficam no `sessions.json` de cada máquina. Uma pasta cravada no Fold não
aparece no PC. O desenho novo (decisões minhas, dentro do que o dono pediu):

1. **O que é de uma máquina fica nela**, ao lado do registro de tarefas: as pastas cravadas nessa máquina
   e a ordem delas, os harness aprendidos e a contagem de uso. Qualquer motor que entra na máquina vê a
   mesma coisa.
2. **O que é da conta inteira fica replicado em todas as máquinas**, e vale a cópia mais nova: a lista de
   máquinas (alias, destino, usuário, porta), as host keys confiadas, a ordem das máquinas no menu, os
   harness cadastrados à mão e os layouts salvos do Mural. Um motor que conhece pelo menos uma máquina
   (pelo seed, no APK pessoal, ou cadastrada à mão) entra nela, puxa a lista e aprende as outras. Se uma
   máquina estiver desligada, as outras têm a cópia.
3. **Fica no aparelho**: o tema, o que está aberto ou fechado no menu, a fonte do terminal, os tokens de
   acesso e a chave SSH do motor. O Mural montado (quais tarefas em quais quadros) fica por motor.
4. **Conflito**: duas edições ao mesmo tempo → vale a última, com a mesma troca atômica (CAS + trava)
   que o registro de tarefas já usa. Nada de servidor central.
5. **Migração**: na primeira vez, cada motor envia o que tem (pastas, máquinas, layouts) para as
   máquinas; as listas se juntam sem apagar nada. Pastas repetidas (mesma máquina e mesmo caminho) viram
   uma só.

## 11. Pensar já na versão pública (GitHub)

"Tudo que eu for fazendo pra mim, vc já vai pensando como vamos fazer no apk público pra o github."

- **Repositório novo e limpo.** A versão pública sai de um repositório novo, só com `motor/`, `ui/`,
  `android/`, `scripts/`, `deploy/` e os documentos revistos, sem o histórico do repositório de trabalho.
- **Tudo que é do dono fica fora do código**: máquinas, IPs, chave, seed, tokens e o "100.64.0.1" do
  deploy entram por configuração. O APK público é o perfil genérico; o pessoal continua só local.
- **O sync da seção 10 serve a qualquer pessoa**: usa as máquinas da própria pessoa, por SSH, sem
  servidor nosso.
- **Presets de agentes** e textos da interface já pensados para terceiros (os presets são uma lista
  aberta; o português continua, inglês depois).
- **Nome:** antes de publicar, conferir se "Tilde" colide com outro app ou projeto conhecido.
- Cada plano de construção deste design termina com uma nota "o que muda para a versão pública".

## 12. Ordem de construção

São partes independentes; cada uma vira um plano, nesta ordem:

1. **Menu em árvore + tarefas com título + pastas guardadas nas máquinas** (seções 4, 5 e o item 1 da
   seção 10). É o que mais muda o uso diário.
2. **Harness**: presets, barra por máquina, aprender (seções 6 e 8b).
3. **Sync das listas da conta** (seção 10, itens 2 a 5).
4. **Temas + nome Tilde** (seções 3 e 7).
5. **Versão pública** (seção 11): projeto separado, depois.

As partes 1 a 4 saem numa entrega única para os motores (seção 5.3), ou em entregas em que cada uma
atualiza VPS, APK pessoal e PC juntos.

## 13. Restrições que continuam

- O APK genérico nunca leva chave, seed, token nem senha.
- A web escuta só em `100.64.0.1:7681`; tokens obrigatórios.
- Nunca `tmux kill-server` em `-L pier`; nunca `unbind -a -T prefix`.
- Sem neon. Textos da interface em português do Brasil.
- Nenhum proxy local de modelo.
- O repositório de trabalho não vai para remoto público; o público é o pacote limpo.
- Commits com caminhos explícitos; nunca os arquivos de outros trabalhos que estejam na mesma pasta.
- Merge é do dono; deploy só com o "sim" dele.

## 14. O que fica com o construtor

- A forma exata da árvore no código, o visual de arrastar e onde salvar a ordem das máquinas.
- Como migrar o registro para a versão nova e como os motores conversam sobre ela.
- A regra exata de "título que não serve" e de "parece segredo", com testes.
- A paleta dos temas Claro e Dark, dentro das restrições.
- O desenho do ícone com `~`.

- Onde exatamente ficam os arquivos novos nas máquinas e o formato deles.

## 15. Decisões minhas para o dono conferir

1. Só o nome visível muda; nada interno é renomeado.
2. Os cinco estados continuam; "em andamento" ganha destaque.
3. A barra mostra só os agentes instalados naquela máquina, com claude, agy e grok primeiro.
4. Command Code roda com `--no-auto-update`.
5. Tema escolhido em ⚙, salvo no aparelho, padrão Escuro, sem modo automático.
6. Nome dado à mão para de ser trocado pelo título automático.
7. No Claro, o terminal continua escuro.
8. Harness novo: o app pergunta uma vez antes de guardar.
9. Sync sem servidor central: o que é da máquina fica nela; o que é da conta fica replicado em todas.
10. Tema, menu aberto/fechado, tokens e chave ficam no aparelho.
11. Entrega única para todos os motores, inclusive o APK genérico.
