// Package registry guarda, na própria máquina remota, a lista de sessões do pier.
// Escritas usam compare-and-swap (sha256 do conteúdo lido) sob flock.
package registry

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"pier/internal/hosts"
)

// Entry é uma sessão registrada numa máquina.
type Entry struct {
	ID          string    `json:"id"`
	Dir         string    `json:"dir"`
	Cmd         string    `json:"cmd"`
	Resume      string    `json:"resume"`
	Label       string    `json:"label"`
	Order       int       `json:"order"`
	Archived    bool      `json:"archived"`
	Created     time.Time `json:"created"`
	Title       string    `json:"title,omitempty"`
	TitleManual bool      `json:"titleManual,omitempty"`
}

// Folder é uma pasta do menu, guardada na máquina para valer em todo aparelho.
type Folder struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Dir   string `json:"dir"`
	Order int    `json:"order"`
}

// File é o conteúdo do sessions.json.
type File struct {
	Version  int      `json:"version"`
	Folders  []Folder `json:"folders"`
	Sessions []Entry  `json:"sessions"`
}

const maxAttempts = 5

// KnownVersion é a versão do formato que este build sabe escrever. Um registro com versão
// maior veio de um Pier mais novo: escrever nele apagaria campos que este build não conhece.
const KnownVersion = 2

// ErrNoChange é devolvido por fn quando nada mudou: Modify então não grava.
var ErrNoChange = errors.New("registro sem mudança")

// StateDir é o diretório do registro em cada máquina, relativo ao $HOME. Os testes de
// integração trocam por um diretório próprio para nunca tocar o registro de verdade.
var StateDir = ".local/state/pier"

var stateDirRe = regexp.MustCompile(`^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$`)

// SetStateDir troca StateDir. Aceita só caminhos relativos simples, sem aspas nem "..".
func SetStateDir(dir string) error {
	ok := stateDirRe.MatchString(dir)
	if ok {
		for _, seg := range strings.Split(dir, "/") {
			if seg == ".." {
				ok = false
				break
			}
		}
	}
	if !ok {
		return fmt.Errorf("diretório de estado inválido: %s", dir)
	}
	StateDir = dir
	return nil
}

// ReadCmd lê o registro. Arquivo ausente imprime nada.
func ReadCmd() string {
	return `cat "$HOME/` + StateDir + `/sessions.json" 2>/dev/null || true`
}

// Parse lê o registro. Conteúdo vazio vira File{Version:1}.
func Parse(b []byte) (File, error) {
	if len(bytes.TrimSpace(b)) == 0 {
		return File{Version: 1}, nil
	}
	var f File
	if err := json.Unmarshal(b, &f); err != nil {
		return File{}, fmt.Errorf("registro inválido: %w", err)
	}
	return f, nil
}

// CASCmd grava o stdin no registro só se o sha256 atual for expectedSHA256.
// Código de saída 3 significa conflito.
func CASCmd(expectedSHA256 string) string {
	script := "umask 077\n" +
		"d=\"$HOME/" + StateDir + "\"; f=\"$d/sessions.json\"; mkdir -p \"$d\" && chmod 700 \"$d\"\n" +
		"command -v sha256sum >/dev/null || exit 4\n" +
		"exec 9>\"$d/lock\"; flock -x 9 || exit 4\n" +
		"cur=$(cat \"$f\" 2>/dev/null | sha256sum | cut -d' ' -f1)\n" +
		"[ \"$cur\" = " + shq(expectedSHA256) + " ] || exit 3\n" +
		"if cat > \"$f.tmp\" && [ -s \"$f.tmp\" ] && mv \"$f.tmp\" \"$f\"; then :; else rc=$?; rm -f \"$f.tmp\"; exit $rc; fi"
	return "sh -c " + shq(script)
}

// shq envolve s em aspas simples para o shell POSIX.
func shq(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// Modify lê o registro, aplica fn e grava com CAS. Em conflito repete a leitura,
// até 5 tentativas. Se fn devolve ErrNoChange, não grava e devolve nil.
func Modify(ctx context.Context, r hosts.Runner, alias string, fn func(*File) error) error {
	for attempt := 0; attempt < maxAttempts; attempt++ {
		raw, err := r.Run(ctx, alias, ReadCmd(), nil)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(raw)
		f, err := Parse(raw)
		if err != nil {
			return err
		}
		// Leitura continua livre; a escrita é recusada antes de fn e antes do CAS.
		if f.Version > KnownVersion {
			return fmt.Errorf("registro de versão %d mais nova que esta versão do Tilde (%d); atualize o app", f.Version, KnownVersion)
		}
		if err := fn(&f); err != nil {
			if errors.Is(err, ErrNoChange) {
				return nil
			}
			return err
		}
		out, err := marshal(f)
		if err != nil {
			return err
		}
		_, err = r.Run(ctx, alias, CASCmd(hex.EncodeToString(sum[:])), out)
		if err == nil {
			return nil
		}
		var ee *hosts.ExitError
		if !errors.As(err, &ee) {
			return err
		}
		switch ee.Code {
		case 3:
			continue // conflito: repete a leitura
		case 4:
			return fmt.Errorf("registro: flock ou sha256sum indisponível em %s", alias)
		default:
			return err
		}
	}
	return fmt.Errorf("registro: conflito persistente após %d tentativas", maxAttempts)
}

// marshal serializa com indentação e quebra de linha final. Grava sempre KnownVersion;
// Folders e Sessions nunca viram null.
func marshal(f File) ([]byte, error) {
	if f.Sessions == nil {
		f.Sessions = []Entry{}
	}
	if f.Folders == nil {
		f.Folders = []Folder{}
	}
	f.Version = KnownVersion
	b, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}
