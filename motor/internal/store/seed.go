// Seed de build: o que o APK pessoal traz na primeira execução (aliases, workspaces,
// lançadores e host keys). Só o motor lê o arquivo, pela flag --seed; o import pela API
// continua sem aceitar host keys.
package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"

	"golang.org/x/crypto/ssh"
)

// seedDoc é o formato de seed: o de export mais as host keys. DisallowUnknownFields
// faz um campo digitado errado virar erro, e não ser ignorado em silêncio.
type seedDoc struct {
	Aliases    []Alias     `json:"aliases"`
	Workspaces []Workspace `json:"workspaces"`
	Launchers  []Launcher  `json:"launchers"`
	HostKeys   []HostKey   `json:"hostKeys"`
}

// NormHostPort valida host:porta e normaliza a porta (h:022 vira h:22), para que a mesma
// chave tenha uma só entrada.
func NormHostPort(hostport string) (string, error) {
	host, port, err := net.SplitHostPort(strings.TrimSpace(hostport))
	if err != nil {
		return "", errors.New("hostPort inválido: use host:porta")
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return "", fmt.Errorf("porta inválida em hostPort: %s", port)
	}
	return net.JoinHostPort(host, strconv.Itoa(n)), nil
}

// ValidHostKey diz se key é uma linha authorized_keys que o ssh entende.
func ValidHostKey(key string) error {
	if _, _, _, _, err := ssh.ParseAuthorizedKey([]byte(strings.TrimSpace(key))); err != nil {
		return fmt.Errorf("chave SSH inválida: %w", err)
	}
	return nil
}

// ApplySeed aplica o seed uma vez só. A primeira vez que o motor o recebe decide: se o state
// já tem aliases, workspaces ou host keys, não aplica nada, só marca SeedApplied. Assim um
// state que o usuário esvazie depois não recebe o seed de novo. Seed inválido vira erro e
// nada é gravado.
func (s *Store) ApplySeed(data []byte) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	var doc seedDoc
	if err := dec.Decode(&doc); err != nil {
		return fmt.Errorf("seed inválido: %w", err)
	}
	hostKeys := make([]HostKey, 0, len(doc.HostKeys))
	for _, hk := range doc.HostKeys {
		hp, err := NormHostPort(hk.HostPort)
		if err != nil {
			return fmt.Errorf("seed inválido: %w", err)
		}
		if err := ValidHostKey(hk.Key); err != nil {
			return fmt.Errorf("seed inválido (%s): %w", hp, err)
		}
		for _, prev := range hostKeys {
			if prev.HostPort == hp && prev.Key != strings.TrimSpace(hk.Key) {
				return fmt.Errorf("seed inválido: host key de %s repetida com chaves diferentes", hp)
			}
		}
		hostKeys = append(hostKeys, HostKey{HostPort: hp, Key: strings.TrimSpace(hk.Key)})
	}
	return s.Update(func(st *State) error {
		if st.SeedApplied {
			return nil
		}
		st.SeedApplied = true
		if len(st.Aliases) > 0 || len(st.Workspaces) > 0 || len(st.HostKeys) > 0 {
			return nil
		}
		// Aliases, workspaces e lançadores pelo mesmo caminho do import; a state vazio não
		// há conflito de alias. ImportJSON ignora hostKeys; essas entram aqui.
		if err := ImportJSON(st, data); err != nil {
			return fmt.Errorf("seed inválido: %w", err)
		}
		st.HostKeys = append(st.HostKeys, hostKeys...)
		return nil
	})
}
