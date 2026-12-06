package sessions

import (
	"regexp"
	"strings"

	"pier/internal/tmux"
)

// contentLine casa "pier-<id> <crc> <bytes>", a linha que ContentCmd imprime por sessão. O id
// é hex nas sessões reais; os testes de integração usam "it"+hex, por isso aceita minúsculas.
var contentLine = regexp.MustCompile(`^(pier-[0-9a-z]+) (\d+ \d+)$`)

// ContentCmd imprime, para cada sessão pier-*, o nome e o checksum da tela ativa (cksum:
// "<crc> <bytes>"). Vai dentro de sh -c, para que o shell de login da máquina (fish, tcsh)
// não precise entender os laços.
func ContentCmd() string {
	script := `tmux -L pier list-sessions -F '#{session_name}' 2>/dev/null | while read s; do case "$s" in pier-*) printf '%s ' "$s"; tmux -L pier capture-pane -p -t "$s" </dev/null 2>/dev/null | cksum;; esac; done`
	return "sh -c " + tmux.Shq(script)
}

// parseContent lê a saída de ContentCmd e devolve o checksum ("<crc> <bytes>") por nome da
// sessão tmux. Linhas que não têm a forma pier-<hex> <crc> <bytes> são ignoradas: uma linha
// ruim não derruba a máquina inteira, e a sessão dela fica sem checksum (vira waiting).
func parseContent(out []byte) map[string]string {
	res := map[string]string{}
	for _, line := range strings.Split(string(out), "\n") {
		m := contentLine.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil {
			continue
		}
		res[m[1]] = m[2]
	}
	return res
}
