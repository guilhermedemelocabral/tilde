// Package title limpa o título de terminal que um programa põe na sessão (#{pane_title}) antes
// de mostrá-lo: tira glifos de spinner, recusa padrões de shell e segredos, e corta no tamanho.
package title

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Max é o número máximo de runas de um título limpo.
const Max = 80

// userHost casa o "usuário@máquina: pasta" que o shell põe no título.
var userHost = regexp.MustCompile(`^[^@\s]+@[^:\s]+:`)

// defaults são títulos genéricos de shell ou ferramenta: não dizem o que a tarefa faz.
var defaults = []string{"bash", "zsh", "sh", "fish", "dash", "tmux", "claude code"}

// secrets são padrões de credencial. Qualquer um deles recusa o título inteiro.
var secrets = []*regexp.Regexp{
	regexp.MustCompile(`(?i)(api[_-]?key|token|senha|password|passwd|secret)\s*[:=]`),
	regexp.MustCompile(`\b(sk|pk|ghp|gho|ghs|github_pat|xox[abp]|glpat)[-_][A-Za-z0-9_-]{10,}`),
	regexp.MustCompile(`AKIA[0-9A-Z]{16}`),
	regexp.MustCompile(`-----BEGIN`),
	regexp.MustCompile(`[A-Za-z0-9+/=_-]{32,}`),
}

// Clean devolve o título limpo e true, ou "" e false se o título deve ser recusado. ignore são
// nomes que não servem de título (ex.: o nome da máquina), comparados sem diferença de maiúsculas.
func Clean(raw string, ignore []string) (string, bool) {
	// O bruto também é checado: tirar glifos do começo não pode esconder um segredo (ex.: o
	// "-----BEGIN" de uma chave privada ou os "--" antes de uma sequência longa).
	if looksSecret(raw) {
		return "", false
	}
	// Tira do começo os glifos (spinner, ícones): toda runa que não é letra nem dígito.
	s := strings.TrimLeftFunc(raw, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	// TrimSpace e espaços repetidos viram um só.
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return "", false
	}
	s = stripAgentSuffix(s, ignore)
	if userHost.MatchString(s) {
		return "", false
	}
	for _, list := range [][]string{ignore, defaults} {
		for _, name := range list {
			if strings.EqualFold(s, name) {
				return "", false
			}
		}
	}
	if looksSecret(s) {
		return "", false
	}
	// Corta em Max runas (não em bytes) e tira o espaço que sobrar na ponta.
	if utf8.RuneCountInString(s) > Max {
		s = string([]rune(s)[:Max])
	}
	return strings.TrimSpace(s), true
}

// agentSeps são os separadores que um programa põe antes do próprio nome no título ("tarefa - grok").
var agentSeps = []string{" - ", " – ", " — ", " | "}

// stripAgentSuffix tira o último sufixo "<separador> X" de s quando X é um nome que não serve de título
// (ignore ou um dos genéricos). Só sai um sufixo. Sem sufixo assim, s fica como está.
func stripAgentSuffix(s string, ignore []string) string {
	best := -1 // início do separador escolhido: o último que vem antes de um nome genérico
	for _, sep := range agentSeps {
		i := strings.LastIndex(s, sep)
		if i <= 0 || i <= best {
			continue
		}
		if isGeneric(s[i+len(sep):], ignore) {
			best = i
		}
	}
	if best < 0 {
		return s
	}
	return s[:best]
}

// isGeneric diz se x é um nome de ignore ou genérico, sem diferença de maiúsculas.
func isGeneric(x string, ignore []string) bool {
	for _, list := range [][]string{ignore, defaults} {
		for _, name := range list {
			if strings.EqualFold(x, name) {
				return true
			}
		}
	}
	return false
}

// looksSecret diz se s casa algum padrão de credencial.
func looksSecret(s string) bool {
	for _, re := range secrets {
		if re.MatchString(s) {
			return true
		}
	}
	return false
}
