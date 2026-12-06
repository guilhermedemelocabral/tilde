// Regiões vivas: o que vai para o leitor de tela e quando. Sem DOM (testes no node).

// Mensagens que ainda não foram anunciadas. A região viva é refeita a cada repintura do menu: anunciar a
// lista inteira toda vez repetiria o erro de uma máquina caída a cada poucos segundos. seen guarda o que já
// foi dito e esquece o que sumiu (a máquina que volta e cai de novo é anunciada de novo).
export function freshMessages(seen: ReadonlySet<string>, now: readonly string[]): { text: string; seen: Set<string> } {
  const next = new Set(now);
  const fresh = [...next].filter((m) => !seen.has(m));
  return { text: fresh.join(". "), seen: next };
}
