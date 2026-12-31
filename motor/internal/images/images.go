// Package images grava na máquina da tarefa a imagem que a tela colou ou escolheu. O agente roda
// lá e lê o arquivo pelo caminho que a tela digita no terminal.
package images

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"pier/internal/hosts"
	"pier/internal/tmux"
)

// Max é o maior arquivo aceito. A tela reduz fotos grandes antes de mandar.
const Max = 10 << 20

// Dir é a pasta das imagens na máquina da tarefa (como o shell de lá a escreve).
const Dir = "$HOME/.cache/tilde/imagens"

// ErrNotImage: os bytes não começam como PNG, JPEG, GIF nem WebP.
var ErrNotImage = errors.New("não é uma imagem PNG, JPEG, GIF ou WebP")

// Sniff diz a extensão pelo começo do arquivo. O tipo que o navegador manda não conta: só os bytes.
func Sniff(b []byte) (ext string, ok bool) {
	switch {
	case bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")):
		return "png", true
	case bytes.HasPrefix(b, []byte("\xff\xd8\xff")):
		return "jpg", true
	case bytes.HasPrefix(b, []byte("GIF87a")), bytes.HasPrefix(b, []byte("GIF89a")):
		return "gif", true
	case len(b) >= 12 && bytes.HasPrefix(b, []byte("RIFF")) && string(b[8:12]) == "WEBP":
		return "webp", true
	}
	return "", false
}

// Name é o nome do arquivo: data e hora, um sufixo aleatório e a extensão. Só letras, dígitos, "-" e ".".
func Name(at time.Time, suffix, ext string) string {
	return at.Format("20060102-150405") + "-" + suffix + "." + ext
}

// Command cria a pasta, grava a entrada padrão no arquivo e imprime o caminho completo. umask 077: só o
// dono lê (uma captura de tela pode ter coisa sensível).
func Command(name string) string {
	n := tmux.Shq(name)
	return `umask 077 && set -C && d="` + Dir + `" && mkdir -p "$d" && chmod 700 "$d" && cat > "$d"/` + n + ` && printf '%s\n' "$d"/` + n
}

// Save confere os bytes, grava na máquina alias e devolve o caminho absoluto lá.
func Save(ctx context.Context, r hosts.Runner, alias string, data []byte, at time.Time, suffix string) (string, error) {
	ext, ok := Sniff(data)
	if !ok {
		return "", ErrNotImage
	}
	out, err := r.Run(ctx, alias, Command(Name(at, suffix, ext)), data)
	if err != nil {
		return "", fmt.Errorf("gravar a imagem em %s: %w", alias, err)
	}
	p := strings.TrimSpace(string(out))
	if p == "" {
		return "", fmt.Errorf("gravar a imagem em %s: o shell não devolveu o caminho", alias)
	}
	return p, nil
}
