// Package order move um item de uma lista para outra posição. Serve às pastas, às sessões e
// às máquinas, que guardam a ordem como uma lista.
package order

import (
	"errors"
	"fmt"
	"slices"
)

// Move devolve uma lista nova com o item de from na posição from+delta. Os outros itens
// mantêm a ordem relativa; a entrada não muda. Erro se delta é 0, se from está fora da
// lista ou se o destino está fora da lista.
func Move[T any](list []T, from, delta int) ([]T, error) {
	if delta == 0 {
		return nil, errors.New("delta deve ser diferente de zero")
	}
	if from < 0 || from >= len(list) {
		return nil, fmt.Errorf("posição %d fora da lista de %d", from, len(list))
	}
	to := from + delta
	if to < 0 || to >= len(list) {
		return nil, fmt.Errorf("destino %d fora da lista de %d", to, len(list))
	}
	out := slices.Clone(list)
	item := out[from]
	out = slices.Delete(out, from, from+1)
	return slices.Insert(out, to, item), nil
}
