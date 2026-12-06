// Package dirs lista as subpastas de um caminho remoto. Monta um script POSIX sh que roda
// num host Linux via hosts.Runner; não executa nada localmente.
package dirs

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"path"
	"slices"
	"strconv"
	"strings"

	"pier/internal/hosts"
	"pier/internal/tmux"
)

// MaxEntries é o número máximo de subpastas devolvidas numa listagem.
const MaxEntries = 1000

var (
	ErrBadPath  = errors.New("caminho inválido: use / ou ~ no começo")
	ErrNotFound = errors.New("pasta não encontrada")
	ErrNotDir   = errors.New("não é uma pasta")
	ErrDenied   = errors.New("sem permissão para abrir a pasta")
)

// Listing é a resposta de uma listagem de pasta.
type Listing struct {
	Path      string   `json:"path"`      // absoluto, com ~ já resolvido
	Parent    string   `json:"parent"`    // "" quando Path é "/"
	Dirs      []string `json:"dirs"`      // nomes das subpastas, inclusive ocultas; nunca nil
	Truncated bool     `json:"truncated"` // havia mais de MaxEntries
}

// scriptBody roda dentro do sh do host. O +1 de MaxEntries sinaliza o corte. Códigos de
// saída: 10 não existe, 11 não é pasta, 12 sem permissão.
var scriptBody = `cd "$p" 2>/dev/null || { [ -e "$p" ] || exit 10; [ -d "$p" ] || exit 11; exit 12; }
[ -r . ] || exit 12
printf '%s\0' "$PWD"
n=0
for d in * .[!.]* ..?*; do
  [ -d "$d" ] || continue
  printf '%s\0' "$d"
  n=$((n+1)); [ "$n" -gt ` + strconv.Itoa(MaxEntries) + ` ] && break
done
exit 0
`

// ListCmd devolve o comando que lista p no host, já envolvido em sh -c.
func ListCmd(p string) (string, error) {
	s, err := script(p)
	if err != nil {
		return "", err
	}
	return "sh -c " + tmux.Shq(s), nil
}

// List lista as subpastas de p no host alias.
func List(ctx context.Context, r hosts.Runner, alias, p string) (Listing, error) {
	cmd, err := ListCmd(p)
	if err != nil {
		return Listing{}, err
	}
	out, err := r.Run(ctx, alias, cmd, nil)
	if err != nil {
		var ee *hosts.ExitError
		if errors.As(err, &ee) {
			switch ee.Code {
			case 10:
				return Listing{}, fmt.Errorf("%w: %s", ErrNotFound, p)
			case 11:
				return Listing{}, fmt.Errorf("%w: %s", ErrNotDir, p)
			case 12:
				return Listing{}, fmt.Errorf("%w: %s", ErrDenied, p)
			}
		}
		return Listing{}, err
	}
	return Parse(out)
}

// Parse lê a saída NUL-separada do script: o primeiro campo é o caminho absoluto, os
// demais são os nomes das subpastas.
func Parse(out []byte) (Listing, error) {
	fields := strings.Split(string(out), "\x00")
	p := fields[0]
	if !strings.HasPrefix(p, "/") {
		return Listing{}, errors.New("saída inválida da listagem")
	}
	names := make([]string, 0, len(fields)-1)
	for _, f := range fields[1:] {
		if f != "" {
			names = append(names, f)
		}
	}
	l := Listing{Path: p, Parent: path.Dir(p)}
	if p == "/" {
		l.Parent = ""
	}
	if len(names) > MaxEntries {
		names = names[:MaxEntries]
		l.Truncated = true
	}
	slices.SortFunc(names, func(a, b string) int {
		return cmp.Or(strings.Compare(strings.ToLower(a), strings.ToLower(b)), strings.Compare(a, b))
	})
	l.Dirs = names
	return l, nil
}

// script monta o script completo: primeiro a atribuição de p, depois o corpo fixo.
func script(p string) (string, error) {
	expr, err := pathExpr(p)
	if err != nil {
		return "", err
	}
	return "p=" + expr + "\n" + scriptBody, nil
}

// pathExpr devolve a expressão shell que resolve p. Só aceita "", "~", "~/..." e caminhos
// absolutos; o resto (relativo, ~usuario, NUL, mais de 4096 bytes) é ErrBadPath.
func pathExpr(p string) (string, error) {
	if len(p) > 4096 || strings.Contains(p, "\x00") {
		return "", ErrBadPath
	}
	switch {
	case p == "" || p == "~":
		return `"$HOME"`, nil
	case strings.HasPrefix(p, "~/"):
		return `"$HOME"/` + tmux.Shq(p[2:]), nil
	case strings.HasPrefix(p, "/"):
		return tmux.Shq(p), nil
	}
	return "", ErrBadPath
}
