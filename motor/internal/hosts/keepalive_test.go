package hosts

import (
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

// Interno ao pacote para encurtar as variáveis de keepalive dos terminais.
func TestAttachKeepaliveClosesDeadStream(t *testing.T) {
	oldInt, oldTo := streamKeepaliveInterval, streamKeepaliveTimeout
	streamKeepaliveInterval = 100 * time.Millisecond
	streamKeepaliveTimeout = 100 * time.Millisecond
	t.Cleanup(func() { streamKeepaliveInterval, streamKeepaliveTimeout = oldInt, oldTo })

	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	cs, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	srv := sshtest.StartServer(t, cs.PublicKey(), func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32 {
		time.Sleep(5 * time.Second) // não produz saída: o Read fica bloqueado
		io.WriteString(stdout, "tarde\n")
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

	st, err := p.Attach(t.Context(), "srv", "slow", 80, 24)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	srv.Freeze()

	readDone := make(chan error, 1)
	go func() {
		_, err := st.Read(make([]byte, 16))
		readDone <- err
	}()
	select {
	case err := <-readDone:
		if err == nil {
			t.Error("Read devolveu sem erro; esperava fechamento pelo keepalive")
		}
	case <-time.After(1500 * time.Millisecond):
		t.Fatal("Read bloqueado: keepalive não fechou o stream")
	}

	waitDone := make(chan error, 1)
	go func() {
		_, err := st.Wait()
		waitDone <- err
	}()
	select {
	case err := <-waitDone:
		if err == nil {
			t.Error("Wait devolveu sem erro; esperava erro após queda")
		}
	case <-time.After(1500 * time.Millisecond):
		t.Fatal("Wait bloqueado após o keepalive fechar o stream")
	}
	st.Close()
}

type keysMap map[string]string

func (m keysMap) Lookup(hostport string) (string, bool) {
	v, ok := m[hostport]
	return v, ok
}

// I4: o keepalive dos terminais fecha só depois de três respostas perdidas seguidas. Duas
// faltas não bastam, e uma resposta zera a contagem.
func TestKeepaliveNeedsThreeMisses(t *testing.T) {
	seq := []bool{false, false, true, false, false, false}
	i := 0
	dead := make(chan struct{})
	probe := func(time.Duration) bool {
		if i >= len(seq) {
			return true
		}
		ok := seq[i]
		i++
		return ok
	}
	stop := watchKeepalive(time.Millisecond, time.Millisecond, probe, func() { close(dead) })
	defer stop()
	select {
	case <-dead:
	case <-time.After(2 * time.Second):
		t.Fatal("não fechou depois de três faltas seguidas")
	}
	if i != 6 {
		t.Fatalf("fechou na sonda %d, quer 6 (três faltas seguidas nas sondas 4 a 6)", i)
	}
}
