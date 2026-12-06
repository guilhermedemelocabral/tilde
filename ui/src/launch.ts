// Token de lançamento: o aparelho abre a tela com #t=<token>. Este módulo tira o token do
// fragmento e devolve o resto (sem o t=) para a URL ficar limpa.

// Aceita "#t=abc", "#x=1&t=abc" ou "t=abc". Sem t= não-vazio, devolve o fragmento intacto.
export function takeLaunchToken(hash: string): { token: string | null; rest: string } {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  if (body === "") return { token: null, rest: "" };

  let token: string | null = null;
  const kept: string[] = [];
  for (const part of body.split("&")) {
    if (token === null && part.startsWith("t=") && part.length > 2) token = part.slice(2);
    else kept.push(part);
  }
  if (token === null) return { token: null, rest: hash };
  return { token, rest: kept.length > 0 ? `#${kept.join("&")}` : "" };
}
