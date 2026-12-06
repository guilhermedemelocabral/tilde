// O painel Copiar mostra a tela do instante em que abriu. No celular, abrir o painel tira o teclado da tela, o
// terminal cresce e o programa em tela cheia redesenha: a URL de login do agy, que com o teclado aberto aparecia
// só em parte ("1–20 of 32 lines"), passa a caber inteira. Medido no APK em 05/12/2026: com o teclado aberto o
// painel entregava 484 dos 704 caracteres da URL. Aqui fica a regra de quando o painel lê a tela de novo.
//
// Só depois de a tela mudar de tamanho com o painel aberto, e só por um prazo: fora disso o painel não se mexe
// (o indicador de espera do programa redesenha a tela o tempo todo, e a pessoa está selecionando texto ali).

// Prazo para o programa redesenhar depois da mudança de tamanho. Medido no APK (emulador, três rodadas): a tela
// do terminal muda de 137 a 186 ms depois de o painel abrir, e o último redesenho chega até 326 ms depois disso.
// 2 s dá folga de seis vezes para rede lenta.
export const REDRAW_WINDOW_MS = 2000;

export interface CopyRefresh {
  opened(): void; // o painel abriu
  closed(): void; // o painel fechou
  resized(): void; // o terminal mudou de tamanho
  rendered(): boolean; // o terminal redesenhou: o painel deve ler a tela de novo?
}

export function createCopyRefresh(now: () => number): CopyRefresh {
  let open = false;
  let resizedAt: number | null = null;
  return {
    opened() {
      open = true;
      resizedAt = null;
    },
    closed() {
      open = false;
      resizedAt = null;
    },
    resized() {
      if (open) resizedAt = now();
    },
    rendered() {
      return resizedAt !== null && now() - resizedAt <= REDRAW_WINDOW_MS;
    },
  };
}
