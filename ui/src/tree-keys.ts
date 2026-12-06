// Regra pura do teclado numa árvore (ou lista) do menu: dada a tecla, a linha atual e as linhas visíveis,
// diz para onde o foco vai e se a linha abre ou fecha. Sem DOM; sidebar.ts liga isto às linhas reais.

// Uma linha visível. level começa em 1. expandable: tem ▸/▾ (aria-expanded); expanded: está aberta.
export interface TreeRow {
  level: number;
  expandable: boolean;
  expanded: boolean;
}

export interface TreeMove {
  index: number; // linha que recebe o foco (a mesma, se o foco não sai dela)
  toggle?: "open" | "close"; // a linha atual abre ou fecha
}

// key é o KeyboardEvent.key. null: a tecla não é de movimento (quem chama deixa o evento seguir).
// Quem não anda (pontas, folha com →, linha sem pai com ←) devolve { index: cur }: a tecla foi
// tratada e nada mais acontece, então quem chama pode cancelar a rolagem da página.
// cur fora da lista (linha sumiu): as setas voltam para a primeira.
export function nextIndex(key: string, cur: number, rows: readonly TreeRow[]): TreeMove | null {
  const last = rows.length - 1;
  if (last < 0) return null;
  switch (key) {
    case "Home":
      return { index: 0 };
    case "End":
      return { index: last };
    case "ArrowDown":
    case "ArrowUp":
    case "ArrowRight":
    case "ArrowLeft":
      break;
    default:
      return null;
  }
  if (cur < 0 || cur > last) return { index: 0 };
  const row = rows[cur];

  if (key === "ArrowDown") return { index: Math.min(cur + 1, last) };
  if (key === "ArrowUp") return { index: Math.max(cur - 1, 0) };

  if (key === "ArrowRight") {
    if (!row.expandable) return { index: cur };
    if (!row.expanded) return { index: cur, toggle: "open" };
    // Aberta: o primeiro filho é a linha seguinte, se ela for mais funda.
    return { index: cur + 1 <= last && rows[cur + 1].level > row.level ? cur + 1 : cur };
  }

  // ArrowLeft: aberta fecha; fechada ou folha sobe para o pai (o primeiro nível menor acima).
  if (row.expandable && row.expanded) return { index: cur, toggle: "close" };
  for (let i = cur - 1; i >= 0; i--) if (rows[i].level < row.level) return { index: i };
  return { index: cur };
}
