package hosts

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"io"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"pier/internal/sshtest"
	"pier/internal/sshx"
)

// idleSetup sobe um servidor de teste e um Pool apontado para ele (alias "srv").
func idleSetup(t *testing.T) (*sshtest.Server, *Pool) {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	cs, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	srv := sshtest.StartServer(t, cs.PublicKey(), func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32 {
		io.WriteString(stdout, "hi\n")
		return 0
	})
	host, ps, _ := net.SplitHostPort(srv.Addr)
	port, _ := strconv.Atoi(ps)
	d := &sshx.Dialer{
		Signer: cs,
		HostKeys: keysMap{net.JoinHostPort(host, ps): strings.TrimSpace(
			string(ssh.MarshalAuthorizedKey(srv.HostKey)))},
	}
	p := NewPool(d, func(string) (sshx.Target, error) {
		return sshx.Target{User: "u", Host: host, Port: port}, nil
	})
	t.Cleanup(func() { p.Close() })
	return srv, p
}

// I4: conexão de controle ociosa, com o servidor congelado, é trocada logo no próximo Run:
// a sonda de keepalive falha em ~1 s, a conexão cai e uma nova é discada.
func TestIdleClientReplacedWhenServerFrozen(t *testing.T) {
	old := controlIdleAfter
	controlIdleAfter = 50 * time.Millisecond
	t.Cleanup(func() { controlIdleAfter = old })

	srv, p := idleSetup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("aquecimento: %v", err)
	}
	time.Sleep(100 * time.Millisecond) // ociosa além do limite
	srv.Freeze()

	done := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_, err := p.Run(ctx, "srv", "echo hi", nil)
		done <- err
	}()
	start := time.Now()
	for srv.Conns() < 2 && time.Since(start) < 3*time.Second {
		time.Sleep(10 * time.Millisecond)
	}
	if srv.Conns() < 2 {
		t.Fatal("conexão ociosa e congelada não foi substituída")
	}
	if el := time.Since(start); el > 1500*time.Millisecond {
		t.Fatalf("substituição levou %v, quer ~1 s", el)
	}
	srv.Unfreeze()
	if err := <-done; err != nil {
		t.Fatalf("Run depois da substituição: %v", err)
	}
}

// Conexão ociosa e saudável não é trocada: a sonda responde e a conexão é reusada.
func TestIdleHealthyClientIsReused(t *testing.T) {
	old := controlIdleAfter
	controlIdleAfter = 50 * time.Millisecond
	t.Cleanup(func() { controlIdleAfter = old })

	srv, p := idleSetup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(100 * time.Millisecond)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatal(err)
	}
	if n := srv.Conns(); n != 1 {
		t.Fatalf("Conns = %d, quer 1 (conexão saudável trocada)", n)
	}
}
