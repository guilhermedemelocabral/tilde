// Telas que só abrem por pedido (configurações, navegador de pastas, editor de layout) saem do pacote inicial
// e vêm por import() na hora do uso (achado C-P3-10). A carga pode falhar (página aberta de uma versão antiga,
// rede fora): quem pediu recebe null e a tela diz o que não abriu, em vez de um clique sem efeito.

// load: o import(). what: o que não abriu, no texto do aviso ("as configurações"). onError: mostra o aviso
// (quem chama sabe como: toast); o erro técnico fica no console.
export async function onDemand<T>(load: () => Promise<T>, what: string, onError: (message: string) => void): Promise<T | null> {
  try {
    return await load();
  } catch (e) {
    console.error(`Não consegui carregar ${what}:`, e);
    try {
      onError(`Não consegui abrir ${what}. Recarregue a página e tente de novo.`);
    } catch {
      // O aviso não pode falhar de novo por cima: o console já tem o motivo.
    }
    return null;
  }
}

// Uma abertura por vez: enquanto a primeira espera (o import() do pedaço ainda chegando), um segundo toque
// recebe a mesma espera em vez de abrir outro diálogo por cima. Terminada (ou falhada), o próximo pedido roda.
export function single<A extends unknown[]>(fn: (...args: A) => Promise<void>): (...args: A) => Promise<void> {
  let pending: Promise<void> | null = null;
  return (...args) => {
    if (pending !== null) return pending;
    const run = fn(...args).finally(() => {
      pending = null;
    });
    pending = run;
    return run;
  };
}
