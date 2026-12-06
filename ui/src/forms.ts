// Funções puras dos formulários de cadastro. Sem DOM, testadas em node.

// Nome sugerido para o alias. IP e IPv6 não viram nome: o usuário digita.
export function aliasNameFromHost(host: string): string {
  const h = host.trim();
  if (h === "" || h.includes(":") || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return "";
  const first = (h.split(".")[0] ?? "").toLowerCase();
  return first.replace(/[^a-z0-9-]/g, "");
}

// Texto em português para o resultado de um teste de alias.
export function testMessage(r: { result: string; detail: string }): string {
  switch (r.result) {
    case "ok":
      return `Conectou como ${r.detail}`;
    case "refused":
      return "Conexão recusada";
    case "auth":
      return "Chave não autorizada nesse servidor";
    case "timeout":
      return "Sem resposta (tempo esgotado)";
    case "hostkey-unknown":
      return "Servidor novo: confira a impressão digital e confie";
    case "hostkey-mismatch":
      return "A identidade do servidor mudou";
    case "error":
      return `Erro: ${r.detail || "falha desconhecida"}`;
    default:
      return `Resultado desconhecido: ${r.result}`;
  }
}

// Dica de quem quer liberar um servidor cuja identidade mudou (a chave salva é a antiga).
// Título da seção de ⚙ com as chaves guardadas dos servidores (settings.ts); a dica aponta para ele pelo nome.
export const HOSTKEYS_TITLE = "Chaves das máquinas";
export const HOSTKEY_HINT = `Para liberar: ⚙ → ${HOSTKEYS_TITLE} → Esquecer`;

export interface MachineIssue {
  text: string; // o que o menu mostra
  trust: boolean; // servidor novo: o menu oferece "Confiar…"
}

// Erro de uma máquina fora do ar. O motor escreve "sem conexão: <código>" (sshx.Classify), e o menu mostra o
// texto do teste de endereço (testMessage), não o código. Servidor novo oferece Confiar…; identidade mudada só
// explica e aponta o ⚙ (confiar às cegas numa chave trocada é o ataque que o aviso existe para barrar).
// Qualquer outro erro do motor fica como veio.
export function machineIssue(error: string): MachineIssue {
  const m = /^sem conexão: (\S+)$/.exec(error.trim());
  if (!m) return { text: error, trust: false };
  const code = m[1] as string;
  switch (code) {
    case "hostkey-unknown":
      return { text: testMessage({ result: code, detail: "" }), trust: true };
    case "hostkey-mismatch":
      return { text: `${testMessage({ result: code, detail: "" })}. ${HOSTKEY_HINT}`, trust: false };
    case "refused":
    case "auth":
    case "timeout":
      return { text: testMessage({ result: code, detail: "" }), trust: false };
    case "error":
      return { text: "Sem conexão", trust: false };
    default:
      return { text: error, trust: false };
  }
}

// Faixa do terminal com a máquina da aba fora do ar. O texto é o do menu (machineIssue), sem "sem conexão" duas
// vezes e sem o código do motor; servidor novo aponta o "Confiar…" da linha da máquina no menu, que é onde a
// impressão digital aparece.
export function offlineText(alias: string, error: string): string {
  const head = `Sem conexão com ${alias}.`;
  const issue = machineIssue(error);
  if (issue.trust) return `${head} Servidor novo: no menu, use Confiar… na linha da máquina.`;
  const text = issue.text.trim().replace(/^sem conexão(:\s*)?/i, "");
  if (text === "") return head;
  return `${head} ${text}${/[.!?…]$/.test(text) ? "" : "."}`;
}

// Resultado de teste é descartado se o endereço mudou desde que o teste começou.
export function isStale(startedUri: string, currentUri: string): boolean {
  return startedUri.trim() !== currentUri.trim();
}
