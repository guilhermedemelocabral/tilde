package auth_test

import (
	"path/filepath"
	"testing"
	"time"

	"pier/internal/auth"
	"pier/internal/store"
)

// Token criado por um processo (pier token mint) e Update feito por outro processo
// (pier serve) não se perdem; revogação por um vale para o outro.
func TestTokensAcrossTwoStores(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	a, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	b, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	token, hash, err := auth.Mint()
	if err != nil {
		t.Fatal(err)
	}
	if err := b.Update(func(st *store.State) error {
		st.Tokens = append(st.Tokens, store.Token{Label: "celular", Hash: hash, Created: time.Now()})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := a.Update(func(st *store.State) error {
		st.Aliases = append(st.Aliases, store.Alias{Name: "ryzen", User: "u", Host: "h", Port: 22})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	reopened, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := auth.Check(reopened.Get().Tokens, token); !ok {
		t.Fatal("token criado por B sumiu do arquivo depois do Update de A")
	}
	if _, ok := auth.Check(a.Get().Tokens, token); !ok {
		t.Fatal("A não aceita o token criado por B")
	}
	if err := b.Update(func(st *store.State) error {
		st.Tokens[0].Revoked = &time.Time{}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, ok := auth.Check(a.Get().Tokens, token); ok {
		t.Fatal("A ainda aceita token revogado por B")
	}
}
