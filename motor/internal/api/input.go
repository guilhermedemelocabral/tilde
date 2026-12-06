package api

import "unicode/utf8"

// inputChunk é o maior pedaço de entrada escrito de uma vez no terminal. O SSH manda cada escrita em pacotes de
// até 32 KiB, e o tmux lê o que chegou de cada pacote: se um pacote termina no meio de um caractere, o resto
// só chega com o pacote seguinte, o tmux desiste de esperar (escape-time, 10 ms) e o caractere some. Medido em
// 05/12/2026: numa colagem de 241 800 bytes sumiam os acentos que caíam em 32 768 e 65 536; a mesma colagem em
// pedaços de 16 KiB cortados entre caracteres chegou inteira. 16 KiB cabe com folga num pacote.
const inputChunk = 16 << 10

// maxRuneTail é quantos bytes de continuação um caractere UTF-8 tem no máximo (o caractere tem até 4 bytes).
const maxRuneTail = 3

// splitInput parte data em pedaços de até max bytes sem cortar um caractere UTF-8: o corte recua até o começo
// do caractere que ficaria partido. Bytes que não são UTF-8 (mais continuações seguidas do que um caractere
// tem) saem cortados no limite, para o corte sempre andar. Os pedaços apontam para data, sem cópia.
func splitInput(data []byte, max int) [][]byte {
	if len(data) == 0 {
		return nil
	}
	if max < 1 || len(data) <= max {
		return [][]byte{data}
	}
	parts := make([][]byte, 0, len(data)/max+1)
	for len(data) > max {
		cut := max
		// data[cut] é o primeiro byte do próximo pedaço: se for continuação, o corte está dentro
		// de um caractere.
		for back := 0; back < maxRuneTail && cut > 1 && !utf8.RuneStart(data[cut]); back++ {
			cut--
		}
		if !utf8.RuneStart(data[cut]) {
			cut = max
		}
		parts = append(parts, data[:cut])
		data = data[cut:]
	}
	return append(parts, data)
}
