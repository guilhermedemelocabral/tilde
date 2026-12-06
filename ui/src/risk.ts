// Regras puras das ações de risco (encerrar e arquivar): o texto da confirmação e o comando de retomada.
// Sem DOM, testadas em node.

// Comando de retomada do lançador que abriu a tarefa. A tarefa guarda o comando (cmd), não o nome do
// lançador: acha-se o lançador pelo comando. Shell puro, lançador sem retomada e comando desconhecido: "".
export function resumeFor(launchers: readonly { cmd: string; resume: string }[], cmd: string): string {
  if (cmd.trim() === "") return "";
  return launchers.find((l) => l.cmd === cmd && l.resume.trim() !== "")?.resume.trim() ?? "";
}

// Texto da confirmação de encerrar: onde a tarefa está, o que acontece e, quando o lançador tem comando
// de retomada, como voltar. Sem o comando, não se promete retomada.
export function endConfirmText(machine: string, project: string, resume: string): string {
  const where = [project.trim() !== "" ? `Projeto ${project.trim()}` : "", machine.trim() !== "" ? `máquina ${machine.trim()}` : ""]
    .filter((x) => x !== "")
    .join(", ");
  // "Projeto x, máquina y." ou, sem o projeto, "Máquina y.": a frase sempre começa em maiúscula.
  const lead = where === "" ? "" : `${where.charAt(0).toUpperCase()}${where.slice(1)}. `;
  const base = `${lead}O que estiver rodando será interrompido.`;
  const r = resume.trim();
  return r === "" ? base : `${base} Dá para retomar depois com ${r}.`;
}

// Corta o texto em max caracteres (pontos de código, para não partir um emoji) com reticências.
export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(0, max - 1)).join("").trimEnd()}…`;
}
