// Altura visível da tela com o teclado virtual aberto (visualViewport). Sem visualViewport, vale a janela.
export function viewportHeight(visualHeight: number | undefined, innerHeight: number): number {
  if (visualHeight === undefined || !Number.isFinite(visualHeight) || visualHeight <= 0) return innerHeight;
  return Math.round(visualHeight);
}

// Pinça (zoom da página) não pode encolher o layout do app: só acompanha com escala 1.
export function isPinched(scale: number | undefined): boolean {
  if (scale === undefined || !Number.isFinite(scale)) return false;
  return Math.abs(scale - 1) > 0.01;
}

// Mantém --app-h igual à altura visível e chama onChange (refit do terminal) quando ela muda.
// onChange é chamado logo na primeira vez: quem passa o callback precisa já ter o que ele usa.
export function followVisualViewport(onChange: () => void): void {
  const vv = globalThis.visualViewport;
  if (!vv) return;
  let last = -1;
  const apply = (): void => {
    if (isPinched(vv.scale)) return;
    const h = viewportHeight(vv.height, globalThis.innerHeight);
    if (h === last) return;
    last = h;
    globalThis.document?.documentElement?.style.setProperty("--app-h", `${h}px`);
    onChange();
  };
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  apply();
}
