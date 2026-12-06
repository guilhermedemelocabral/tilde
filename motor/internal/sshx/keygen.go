package sshx

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/crypto/ssh"
)

// GenerateKey cria um par ed25519 novo: a privada em path (formato OpenSSH, 0600) e a
// pública em path+".pub" (authorized_keys, 0644). Recusa sobrescrever um arquivo que já
// existe. Cria a pasta de path (0700) se faltar. Nunca devolve nem registra a privada.
func GenerateKey(path, comment string) error {
	if _, err := os.Stat(path); err == nil {
		return fmt.Errorf("%s já existe", path)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}

	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	block, err := ssh.MarshalPrivateKey(priv, comment)
	if err != nil {
		return err
	}
	sshPub, err := ssh.NewPublicKey(pub)
	if err != nil {
		return err
	}

	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if err := writeAtomic(path, pem.EncodeToMemory(block), 0o600); err != nil {
		return err
	}
	return writeAtomic(path+".pub", []byte(authorizedLine(sshPub, comment)+"\n"), 0o644)
}

// PublicKeyLine devolve a chave pública de signer no formato authorized_keys, com o
// comentário no fim (sem espaço final se o comentário for vazio).
func PublicKeyLine(signer ssh.Signer, comment string) string {
	return authorizedLine(signer.PublicKey(), comment)
}

// authorizedLine monta a linha authorized_keys de pk com o comentário.
func authorizedLine(pk ssh.PublicKey, comment string) string {
	line := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pk)))
	if comment == "" {
		return line
	}
	return line + " " + comment
}

// writeAtomic grava data num arquivo temporário da mesma pasta e troca pelo destino,
// para que uma queda no meio não deixe a chave pela metade.
func writeAtomic(path string, data []byte, perm fs.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName) // no-op depois do rename bem-sucedido

	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmpName, perm); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}
