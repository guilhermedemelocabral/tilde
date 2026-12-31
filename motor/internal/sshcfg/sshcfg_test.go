package sshcfg

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"pier/internal/store"
)

func TestParseValidAndMultipleHosts(t *testing.T) {
	cfg := `
# Comentário inicial
Host VPS-Prod prod-backup
  HostName 100.64.0.10
  User deploy
  Port 2222

Host dev
  hostname=192.168.1.5
  user = alice
`
	got := Parse([]byte(cfg))
	want := []Entry{
		{Name: "vps-prod", User: "deploy", Host: "100.64.0.10", Port: 2222},
		{Name: "prod-backup", User: "deploy", Host: "100.64.0.10", Port: 2222},
		{Name: "dev", User: "alice", Host: "192.168.1.5", Port: 22},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Parse() = %+v, want %+v", got, want)
	}
	for _, e := range got {
		if err := store.ValidateAlias(store.Alias{Name: e.Name, User: e.User, Host: e.Host, Port: e.Port}); err != nil {
			t.Errorf("ValidateAlias(%+v) falhou: %v", e, err)
		}
	}
}

func TestParseIgnoresWildcardsMatchAndUnsafeDirectives(t *testing.T) {
	cfg := `
Host *
  User globaluser
  HostName should-be-ignored
  IdentityFile ~/.ssh/id_rsa
  Include ~/.ssh/other
  ProxyCommand ssh -W %h:%p bastion
  LocalCommand echo pwn

Host web-*.internal api-? !excluded good-one
  HostName 10.0.0.5
  User ubuntu
  IdentityFile /etc/secret
  ProxyCommand nc %h %p
  LocalCommand whoami

Match host secret
  HostName 10.0.0.99
  User root
`
	got := Parse([]byte(cfg))
	want := []Entry{
		{Name: "good-one", User: "ubuntu", Host: "10.0.0.5", Port: 22},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Parse() = %+v, want %+v", got, want)
	}
}

func TestParseMatchClosesPreviousHost(t *testing.T) {
	cfg := `
Host alpha
  HostName 10.0.0.1

Match user admin
  User leaked
`
	got := Parse([]byte(cfg))
	if len(got) != 0 {
		t.Fatalf("Match não deve vazar User para Host anterior: %+v", got)
	}
}

func TestParseSkipsIncompleteInvalidPortDuplicatesAndBadNames(t *testing.T) {
	cfg := `
Host sem-user
  HostName 10.0.0.1

Host sem-host
  User root

Host porta-alta
  HostName 10.0.0.2
  User root
  Port 70000

Host porta-zero
  HostName 10.0.0.3
  User root
  Port 0

Host porta-texto
  HostName 10.0.0.4
  User root
  Port ssh

Host bad_name nome.com 123456789012345678901234567890123
  HostName 10.0.0.5
  User root

Host dup
  HostName 10.0.0.6
  User primeiro
  Port 2200

Host DUP
  HostName 10.0.0.7
  User segundo
  Port 2201
`
	got := Parse([]byte(cfg))
	want := []Entry{
		{Name: "dup", User: "primeiro", Host: "10.0.0.6", Port: 2200},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Parse() = %+v, want %+v", got, want)
	}
}

func TestReadFileNotExist(t *testing.T) {
	got, err := ReadFile(filepath.Join(t.TempDir(), "nao-existe"))
	if err != nil {
		t.Fatalf("ReadFile() erro inesperado = %v", err)
	}
	if got != nil {
		t.Fatalf("ReadFile() = %+v, want nil", got)
	}
}

func TestReadFileValidAndOversized(t *testing.T) {
	dir := t.TempDir()
	okPath := filepath.Join(dir, "config")
	if err := os.WriteFile(okPath, []byte("Host srv1\n  HostName 10.0.0.8\n  User bob\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := ReadFile(okPath)
	if err != nil {
		t.Fatalf("ReadFile(ok) erro = %v", err)
	}
	want := []Entry{{Name: "srv1", User: "bob", Host: "10.0.0.8", Port: 22}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ReadFile(ok) = %+v, want %+v", got, want)
	}

	bigPath := filepath.Join(dir, "big")
	if err := os.WriteFile(bigPath, []byte(strings.Repeat("#", maxConfigBytes+1)), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ReadFile(bigPath); err == nil {
		t.Fatal("ReadFile(big) deveria falhar quando excede maxConfigBytes")
	}
}
