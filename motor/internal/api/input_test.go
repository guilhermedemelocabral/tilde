package api

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"

	"pier/internal/hosts"
)

// joinParts junta os pedaços, para conferir que nada se perdeu nem trocou de ordem.
func joinParts(parts [][]byte) []byte {
	return bytes.Join(parts, nil)
}

func TestSplitInputSmallStaysWhole(t *testing.T) {
	in := []byte("ls -la\r")
	parts := splitInput(in, 8)
	if len(parts) != 1 || !bytes.Equal(parts[0], in) {
		t.Fatalf("partes = %q, quer uma só com a entrada inteira", parts)
	}
	if got := splitInput(nil, 8); len(got) != 0 {
		t.Fatalf("entrada vazia deu %d partes, quer 0", len(got))
	}
}

// O corte nunca cai no meio de um caractere: é o que o tmux perde (medido em 05/12, evidencia
// f1/11-colagem-grande-causa.txt e f1/12-marcador-partido.txt).
func TestSplitInputNeverCutsACharacter(t *testing.T) {
	cases := map[string]string{
		"dois bytes":   strings.Repeat("ação coração maçã ", 40),
		"três bytes":   strings.Repeat("preço em €, ¥ e ₩; ", 40),
		"quatro bytes": strings.Repeat("ok 😀 feito 🚀 ", 40),
	}
	for name, text := range cases {
		in := []byte(text)
		// Todos os tamanhos pequenos: algum deles põe o limite em cada byte de cada caractere.
		for max := 4; max <= 23; max++ {
			parts := splitInput(in, max)
			if !bytes.Equal(joinParts(parts), in) {
				t.Fatalf("%s, max %d: a junção das partes difere da entrada", name, max)
			}
			for i, p := range parts {
				if len(p) == 0 || len(p) > max {
					t.Fatalf("%s, max %d: parte %d tem %d bytes", name, max, i, len(p))
				}
				if !utf8.Valid(p) {
					t.Fatalf("%s, max %d: parte %d corta um caractere: %q", name, max, i, p)
				}
			}
		}
	}
}

// Bytes que não são UTF-8 (uma corrida de bytes de continuação maior que qualquer caractere) não travam o
// corte: sai no limite, sem perder nada.
func TestSplitInputInvalidBytesStillProgress(t *testing.T) {
	in := bytes.Repeat([]byte{0x80}, 50)
	parts := splitInput(in, 8)
	if !bytes.Equal(joinParts(parts), in) {
		t.Fatalf("a junção das partes difere da entrada")
	}
	for i, p := range parts {
		if len(p) == 0 || len(p) > 8 {
			t.Fatalf("parte %d tem %d bytes, quer de 1 a 8", i, len(p))
		}
	}
}

// Uma colagem grande chega ao terminal em escritas de até inputChunk bytes, nenhuma cortando um caractere.
func TestAttachLargePasteNeverSplitsACharacter(t *testing.T) {
	streams := make(chan *fakeStream, 1)
	e, url := attachServer(t, func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
		f := newFakeStream()
		streams <- f
		return f, nil
	})
	c, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	f := <-streams
	// 93 bytes por linha, com acentos: como a colagem medida, em que o limite de 32 KiB caiu dentro de um acento.
	paste := []byte(strings.Repeat("linha 00000 ação coração maçã índio útil àquela über ñandú 0123456789 abcdefghij\r", 1200))
	writeMsg(t, c, websocket.MessageBinary, paste)

	var got []byte
	deadline := time.After(10 * time.Second)
	for len(got) < len(paste) {
		select {
		case w := <-f.writes:
			if len(w) > inputChunk {
				t.Fatalf("escrita de %d bytes, quer no máximo %d", len(w), inputChunk)
			}
			if !utf8.Valid(w) {
				t.Fatalf("escrita corta um caractere: começa com %q e termina com %q", w[:4], w[len(w)-4:])
			}
			got = append(got, w...)
		case <-deadline:
			t.Fatalf("chegaram %d de %d bytes", len(got), len(paste))
		}
	}
	if !bytes.Equal(got, paste) {
		t.Fatalf("o terminal recebeu bytes diferentes dos colados")
	}
}
