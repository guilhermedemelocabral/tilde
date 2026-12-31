package auth

import (
	"fmt"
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

func TestLimiterSweepAndCap(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	l := &Limiter{Now: func() time.Time { return now }}
	for i := 0; i < 20; i++ {
		l.Fail(fmt.Sprintf("10.0.1.%d", i))
	}
	if len(l.fails) != 20 {
		t.Fatalf("len(fails) = %d, quer 20", len(l.fails))
	}
	// Após failWindow, uma chamada para outro IP deve podar globalmente os vencidos.
	now = now.Add(failWindow + time.Second)
	l.Fail("10.0.2.1")
	if len(l.fails) != 1 {
		t.Fatalf("poda global não removeu vencidos: len(fails) = %d, quer 1", len(l.fails))
	}
	// Teto rígido maxTrackedIPs com IPs todos dentro da janela.
	for i := 0; i < maxTrackedIPs+100; i++ {
		l.Fail(fmt.Sprintf("10.1.%d.%d", i/256, i%256))
	}
	if len(l.fails) > maxTrackedIPs {
		t.Fatalf("len(fails) = %d excedeu teto %d", len(l.fails), maxTrackedIPs)
	}
}

func TestLimiterEvictsUnblockedBeforeBlocked(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	l := &Limiter{Now: func() time.Time { return now }}
	blockedIP := "10.9.0.1"
	for i := 0; i < maxFails; i++ {
		l.Fail(blockedIP)
	}
	if l.Allowed(blockedIP) {
		t.Fatal("IP bloqueado deveria estar negado antes da saturação")
	}
	oldestOpenIP := "10.10.0.0"
	now = now.Add(time.Millisecond)
	l.Fail(oldestOpenIP)
	for i := 1; i < maxTrackedIPs-1; i++ {
		now = now.Add(time.Millisecond)
		l.Fail(fmt.Sprintf("10.10.%d.%d", i/256, i%256))
	}
	if len(l.fails) != maxTrackedIPs {
		t.Fatalf("len(fails) = %d, quer %d", len(l.fails), maxTrackedIPs)
	}
	// Novo IP excede o teto: deve evictar o mais antigo não bloqueado, não o blockedIP.
	now = now.Add(time.Millisecond)
	l.Fail("10.11.0.1")
	if len(l.fails) != maxTrackedIPs {
		t.Fatalf("len(fails) = %d, quer %d", len(l.fails), maxTrackedIPs)
	}
	if l.Allowed(blockedIP) {
		t.Fatal("IP bloqueado foi evictado quando havia IPs não bloqueados no teto")
	}
	if _, ok := l.fails[oldestOpenIP]; ok {
		t.Fatalf("IP não bloqueado mais antigo (%s) deveria ter sido evictado", oldestOpenIP)
	}
}
