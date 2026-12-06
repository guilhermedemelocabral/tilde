package title

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestClean(t *testing.T) {
	cases := []struct {
		name   string
		raw    string
		ignore []string
		want   string
		ok     bool
	}{
		{"glifo de spinner", "✳ Corrige login no deploy", nil, "Corrige login no deploy", true},
		{"glifo braille", "⠂ Revisa testes", nil, "Revisa testes", true},
		{"máquina ignorada", "ryzen", []string{"ryzen"}, "", false},
		{"usuário@máquina do shell", "usuario@maquina: ~/pier", nil, "", false},
		{"padrão Claude Code", "Claude Code", nil, "", false},
		{"claude ignorado sem diferença de maiúsculas", "claude", []string{"claude"}, "", false},
		{"shell padrão", "bash", nil, "", false},
		{"token com atribuição", "token=abc123", nil, "", false},
		{"chave de API", "sk-ant-api03-abcdefghijkl", nil, "", false},
		{"hash hexadecimal de 40 caracteres", "0123456789abcdef0123456789abcdef01234567", nil, "", false},
		{"só espaço e glifo", "   ✳   ", nil, "", false},
		{"espaços repetidos viram um", "Corrige   o    login", nil, "Corrige o login", true},
		{"título longo corta em runas", strings.Repeat("ç", 100), nil, strings.Repeat("ç", 80), true},
		{"cabeçalho de chave privada", "-----BEGIN RSA PRIVATE KEY-----", nil, "", false},
		{"cabeçalho de chave com glifo antes", "✳ -----BEGIN OPENSSH PRIVATE KEY-----", nil, "", false},
		{"chave AWS", "AKIAABCDEFGHIJKLMNOP", nil, "", false},
		{"token do GitHub", "ghp_abcdefghijklmnop", nil, "", false},
		{"senha com dois-pontos", "password: x", nil, "", false},
		{"sequência longa com traços no começo", "--abcdefghijABCDEFGHIJ0123456789x", nil, "", false},
		{"palavra token em frase comum", "Corrige o token do login", nil, "Corrige o token do login", true},
		{"sufixo de agente com hífen tira o nome", "Portuguese request for OK-only response - grok", []string{"grok"}, "Portuguese request for OK-only response", true},
		{"sufixo de agente com barra tira o nome padrão", "Refatora o motor | Claude Code", nil, "Refatora o motor", true},
		{"sufixo com travessão en dash", "Ajusta a fila – grok", []string{"grok"}, "Ajusta a fila", true},
		{"sufixo com travessão em dash", "Ajusta a fila — grok", []string{"grok"}, "Ajusta a fila", true},
		{"sufixo igual ao título recusa", "grok - grok", []string{"grok"}, "", false},
		{"sufixo que não é ignorado fica", "A - B", nil, "A - B", true},
		{"só um sufixo sai", "A - grok - grok", []string{"grok"}, "A - grok", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, ok := Clean(c.raw, c.ignore)
			if ok != c.ok || got != c.want {
				t.Fatalf("Clean(%q) = (%q, %v), quer (%q, %v)", c.raw, got, ok, c.want, c.ok)
			}
			if utf8.RuneCountInString(got) > Max {
				t.Fatalf("Clean(%q) tem %d runas, máximo %d", c.raw, utf8.RuneCountInString(got), Max)
			}
		})
	}
}

func TestMaxIs80(t *testing.T) {
	if Max != 80 {
		t.Fatalf("Max = %d, quer 80", Max)
	}
}
