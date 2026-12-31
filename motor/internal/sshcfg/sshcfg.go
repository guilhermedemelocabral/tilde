// Package sshcfg lê entradas simples (Host, HostName, User, Port) de um arquivo
// no formato ~/.ssh/config sem ler chaves privadas, Include ou comandos externos.
package sshcfg

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"pier/internal/store"
)

const maxConfigBytes = 1 << 20 // 1 MiB

// Entry representa um host válido extraído de ~/.ssh/config.
type Entry struct {
	Name string `json:"name"`
	User string `json:"user"`
	Host string `json:"host"`
	Port int    `json:"port"`
}

type block struct {
	names    []string
	hostName string
	user     string
	port     int
	badPort  bool
}

// Parse analisa o conteúdo de um arquivo ~/.ssh/config.
//
// Escolha de escopo: apenas blocos Host específicos (sem curingas "*", "?" ou "!")
// são considerados; blocos curinga (como "Host *") e blocos "Match" são ignorados
// para manter a importação simples e previsível. Apenas as diretivas Host, HostName,
// User e Port são lidas; IdentityFile, Include, ProxyCommand, LocalCommand e demais
// diretivas são ignoradas. Blocos sem HostName ou User, com porta inválida ou cujo
// nome normalizado não passe em store.ValidateAlias são descartados. Em caso de
// nomes duplicados, mantém-se o primeiro.
func Parse(data []byte) []Entry {
	out := []Entry{}
	seen := map[string]bool{}
	var cur *block

	flush := func() {
		if cur == nil {
			return
		}
		b := cur
		cur = nil
		if b.badPort || b.hostName == "" || b.user == "" {
			return
		}
		port := b.port
		if port == 0 {
			port = 22
		}
		for _, rawName := range b.names {
			name := strings.ToLower(rawName)
			if seen[name] {
				continue
			}
			a := store.Alias{
				Name: name,
				User: b.user,
				Host: b.hostName,
				Port: port,
			}
			if store.ValidateAlias(a) != nil {
				continue
			}
			seen[name] = true
			out = append(out, Entry{
				Name: name,
				User: b.user,
				Host: b.hostName,
				Port: port,
			})
		}
	}

	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(strings.TrimSuffix(line, "\r"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, val, ok := splitDirective(line)
		if !ok {
			continue
		}
		switch strings.ToLower(key) {
		case "host":
			flush()
			var names []string
			for _, pat := range strings.Fields(val) {
				if strings.ContainsAny(pat, "*?!") {
					continue
				}
				names = append(names, pat)
			}
			if len(names) > 0 {
				cur = &block{names: names}
			}
		case "match":
			// Fecha o bloco Host anterior para que diretivas do Match não vazem nele.
			flush()
		case "hostname":
			if cur != nil && cur.hostName == "" {
				cur.hostName = unquote(val)
			}
		case "user":
			if cur != nil && cur.user == "" {
				cur.user = unquote(val)
			}
		case "port":
			if cur != nil && cur.port == 0 && !cur.badPort {
				p, err := strconv.Atoi(unquote(val))
				if err != nil || p < 1 || p > 65535 {
					cur.badPort = true
				} else {
					cur.port = p
				}
			}
		}
	}
	flush()
	return out
}

// ReadFile lê e analisa path (ex.: ~/.ssh/config).
// Arquivo inexistente retorna nil, nil. Arquivos maiores que maxConfigBytes retornam erro.
func ReadFile(path string) ([]Entry, error) {
	f, err := os.Open(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, maxConfigBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxConfigBytes {
		return nil, fmt.Errorf("arquivo ssh config excede %d bytes", maxConfigBytes)
	}
	return Parse(data), nil
}

// splitDirective separa "Key Value", "Key=Value" ou "Key = Value".
func splitDirective(line string) (key, val string, ok bool) {
	eq := strings.IndexByte(line, '=')
	ws := strings.IndexAny(line, " \t")
	switch {
	case eq >= 0 && (ws < 0 || eq < ws):
		key = strings.TrimSpace(line[:eq])
		val = strings.TrimSpace(line[eq+1:])
	case ws >= 0:
		key = strings.TrimSpace(line[:ws])
		val = strings.TrimSpace(line[ws+1:])
		if after, found := strings.CutPrefix(val, "="); found {
			val = strings.TrimSpace(after)
		}
	default:
		return "", "", false
	}
	if key == "" || val == "" {
		return "", "", false
	}
	return key, val, true
}

func unquote(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 && ((s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'')) {
		return s[1 : len(s)-1]
	}
	return s
}
