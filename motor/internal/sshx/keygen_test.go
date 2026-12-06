package sshx_test

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"pier/internal/sshx"
)

func TestGenerateKeyCreatesUsableKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "id_ed25519")
	if err := sshx.GenerateKey(path, "pier-teste"); err != nil {
		t.Fatal(err)
	}

	signer, err := sshx.LoadSigner(path)
	if err != nil {
		t.Fatalf("LoadSigner: %v", err)
	}

	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Fatalf("perm da privada = %o, quer 600", perm)
		}
	}

	pubRaw, err := os.ReadFile(path + ".pub")
	if err != nil {
		t.Fatalf("falta a .pub: %v", err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path + ".pub")
		if err != nil {
			t.Fatal(err)
		}
		if perm := info.Mode().Perm(); perm != 0o644 {
			t.Fatalf("perm da .pub = %o, quer 644", perm)
		}
	}

	pub, comment, _, _, err := ssh.ParseAuthorizedKey(pubRaw)
	if err != nil {
		t.Fatalf("ParseAuthorizedKey(.pub): %v", err)
	}
	if string(pub.Marshal()) != string(signer.PublicKey().Marshal()) {
		t.Fatal("a .pub não combina com a chave privada")
	}
	if comment != "pier-teste" {
		t.Fatalf("comentário da .pub = %q, quer %q", comment, "pier-teste")
	}
	if line := sshx.PublicKeyLine(signer, "pier-teste"); line != strings.TrimSpace(string(pubRaw)) {
		t.Fatalf("PublicKeyLine = %q, quer %q", line, strings.TrimSpace(string(pubRaw)))
	}
}

func TestGenerateKeyDoesNotOverwrite(t *testing.T) {
	path := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(path, []byte("antiga"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := sshx.GenerateKey(path, "pier"); err == nil {
		t.Fatal("GenerateKey sobre arquivo existente devolveu nil")
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "antiga" {
		t.Fatalf("a chave existente foi sobrescrita: %q", got)
	}
}

func TestGenerateKeyCreatesParentDir(t *testing.T) {
	path := filepath.Join(t.TempDir(), "novo", "sub", "id_ed25519")
	if err := sshx.GenerateKey(path, "pier"); err != nil {
		t.Fatal(err)
	}
	if _, err := sshx.LoadSigner(path); err != nil {
		t.Fatalf("LoadSigner: %v", err)
	}
}
