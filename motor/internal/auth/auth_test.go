package auth

import (
	"testing"
	"time"

	"pier/internal/store"
)

func TestMintLengthAndHash(t *testing.T) {
	token, hash, err := Mint()
	if err != nil {
		t.Fatal(err)
	}
	if len(token) != 43 {
		t.Fatalf("len(token) = %d, quer 43", len(token))
	}
	if len(hash) != 64 {
		t.Fatalf("len(hash) = %d, quer 64", len(hash))
	}
	if Hash(token) != hash {
		t.Fatal("Hash(token) difere do hash devolvido por Mint")
	}
	label, ok := Check([]store.Token{{Label: "pc", Hash: hash}}, token)
	if !ok || label != "pc" {
		t.Fatalf("Check = (%q, %v), quer (\"pc\", true)", label, ok)
	}
	if _, ok := Check([]store.Token{{Label: "pc", Hash: hash}}, token+"x"); ok {
		t.Fatal("token errado foi aceito")
	}
}

func TestRevokedTokenFails(t *testing.T) {
	token, hash, err := Mint()
	if err != nil {
		t.Fatal(err)
	}
	revoked := time.Now()
	tokens := []store.Token{{Label: "pc", Hash: hash, Revoked: &revoked}}
	if _, ok := Check(tokens, token); ok {
		t.Fatal("token revogado foi aceito")
	}
}

func TestLimiter(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	l := &Limiter{Now: func() time.Time { return now }}
	for i := 0; i < 5; i++ {
		if !l.Allowed("10.0.0.1") {
			t.Fatalf("bloqueou antes da 5a falha (i=%d)", i)
		}
		l.Fail("10.0.0.1")
	}
	if l.Allowed("10.0.0.1") {
		t.Fatal("5 falhas e ainda permitido")
	}
	if !l.Allowed("10.0.0.2") {
		t.Fatal("falhas de um IP bloquearam outro IP")
	}
	now = now.Add(61 * time.Second)
	if !l.Allowed("10.0.0.1") {
		t.Fatal("após 61 s ainda bloqueado")
	}
}
