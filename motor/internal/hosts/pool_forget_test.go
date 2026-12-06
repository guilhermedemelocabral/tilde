package hosts_test

import (
	"context"
	"testing"
	"time"
)

// I3: Forget fecha a conexão de controle do alias; a próxima chamada disca de novo.
func TestForgetClosesConnection(t *testing.T) {
	srv, p := setup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("aquecimento: %v", err)
	}
	if n := srv.ActiveConns(); n != 1 {
		t.Fatalf("conexões abertas = %d, quer 1", n)
	}
	p.Forget("srv")
	deadline := time.Now().Add(2 * time.Second)
	for srv.ActiveConns() != 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if n := srv.ActiveConns(); n != 0 {
		t.Fatalf("conexão esquecida continua aberta: %d", n)
	}
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("Run depois de Forget: %v", err)
	}
	if n := srv.Conns(); n != 2 {
		t.Fatalf("Conns = %d, quer 2 (redial depois de Forget)", n)
	}
}

// Forget em alias sem conexão não faz nada e não dá erro.
func TestForgetUnknownAliasIsNoop(t *testing.T) {
	_, p := setup(t)
	p.Forget("nunca-usado")
}
