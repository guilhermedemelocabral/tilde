package main

import (
	"path/filepath"
	"strings"
	"testing"

	"pier/internal/store"
)

// Com --launch-token-env apontando para uma variável vazia, o serve recusa antes de
// abrir o store ou a chave.
func TestLaunchTokenEnvEmptyIsError(t *testing.T) {
	t.Setenv("PIER_TESTE_LANCAMENTO", "")
	err := serve([]string{"--launch-token-env", "PIER_TESTE_LANCAMENTO"})
	if err == nil || !strings.Contains(err.Error(), "variável PIER_TESTE_LANCAMENTO vazia") {
		t.Fatalf("erro = %v, quer 'variável PIER_TESTE_LANCAMENTO vazia'", err)
	}
}

// --remote-state-dir com valor inválido sai com erro antes de qualquer efeito.
func TestRemoteStateDirFlagRejectsBadValue(t *testing.T) {
	err := serve([]string{"--remote-state-dir", "a'b"})
	if err == nil || !strings.Contains(err.Error(), "diretório de estado inválido: a'b") {
		t.Fatalf("erro = %v, quer 'diretório de estado inválido: a'b'", err)
	}
}

// Seed com arquivo ausente: erro claro enquanto o state não decidiu; depois de decidido,
// o arquivo nem é lido (pode ter sido apagado do aparelho).
func TestApplySeedMissingFile(t *testing.T) {
	st, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	err = applySeed(st, filepath.Join(t.TempDir(), "nao-existe.json"))
	if err == nil || !strings.Contains(err.Error(), "seed:") {
		t.Fatalf("erro = %v, quer erro de seed ausente", err)
	}
	if err := st.Update(func(s *store.State) error { s.SeedApplied = true; return nil }); err != nil {
		t.Fatal(err)
	}
	if err := applySeed(st, filepath.Join(t.TempDir(), "nao-existe.json")); err != nil {
		t.Fatalf("seed decidido ainda lê o arquivo: %v", err)
	}
}
