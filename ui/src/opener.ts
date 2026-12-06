// Quem abriu um diálogo, para o foco voltar a ele ao fechar. Sem DOM (testes no node): o elemento é genérico.

// active: o controle com foco agora (null se o foco está no body). dialog: o diálogo aberto que contém o foco,
// ou, com o foco solto no body, o último aberto (null sem nenhum). openerOf: o opener que cada diálogo
// guardou ao abrir (undefined: diálogo que não passou por openDialog, como o do token).
//
// Um diálogo aberto de dentro de outro (o menu ⋯ abre Renomear ou Editar) não tem como opener o botão do
// primeiro, que sai do documento quando ele fecha: o opener é o do primeiro, a linha ou o ⋯ de onde tudo
// começou. Opener null do primeiro (nada tinha foco) também passa adiante.
export function resolveOpener<T>(active: T | null, dialog: T | null, openerOf: (d: T) => T | null | undefined): T | null {
  if (dialog !== null) {
    const o = openerOf(dialog);
    if (o !== undefined) return o;
  }
  return active;
}
