package sshx_test

import (
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"errors"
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

type fakeKeys map[string]string

func (f fakeKeys) Lookup(hostport string) (string, bool) {
	v, ok := f[hostport]
	return v, ok
}

func newSigner(t *testing.T) ssh.Signer {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func authKey(pub ssh.PublicKey) string {
	return strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pub)))
}

func splitAddr(t *testing.T, addr string) (string, int) {
	t.Helper()
	host, p, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(p)
	if err != nil {
		t.Fatal(err)
	}
	return host, port
}

func execFn(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32 {
	switch cmd {
	case "echo hi":
		io.WriteString(stdout, "hi\n")
	case "whoami":
		io.WriteString(stdout, "tester\n")
	case "fail":
		io.WriteString(stderr, "x")
		return 3
	}
	return 0
}

func TestDialUnknownHostKey(t *testing.T) {
	cs := newSigner(t)
	addr, _ := sshtest.Start(t, cs.PublicKey(), execFn)
	host, port := splitAddr(t, addr)
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{}}

	c, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if err == nil {
		c.Close()
		t.Fatal("esperava erro de host key desconhecida")
	}
	var hke *sshx.HostKeyError
	if !errors.As(err, &hke) {
		t.Fatalf("erro = %T %v, esperava *HostKeyError", err, err)
	}
	if hke.Mismatch {
		t.Error("Mismatch = true, esperava false")
	}
	if !strings.HasPrefix(hke.Fingerprint, "SHA256:") {
		t.Errorf("Fingerprint = %q, esperava prefixo SHA256:", hke.Fingerprint)
	}
	if hke.HostPort != net.JoinHostPort(host, strconv.Itoa(port)) {
		t.Errorf("HostPort = %q", hke.HostPort)
	}
}

func TestDialTrustedHostKey(t *testing.T) {
	cs := newSigner(t)
	addr, hostKey := sshtest.Start(t, cs.PublicKey(), execFn)
	host, port := splitAddr(t, addr)
	hp := net.JoinHostPort(host, strconv.Itoa(port))
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{hp: authKey(hostKey)}}

	c, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	defer c.Close()
	s, err := c.NewSession()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	out, err := s.Output("echo hi")
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != "hi\n" {
		t.Errorf("saida = %q, esperava %q", out, "hi\n")
	}
	if got := sshx.Classify(nil); got != "ok" {
		t.Errorf("Classify(nil) = %q", got)
	}
}

func TestDialHostKeyMismatch(t *testing.T) {
	cs := newSigner(t)
	addr, _ := sshtest.Start(t, cs.PublicKey(), execFn)
	host, port := splitAddr(t, addr)
	hp := net.JoinHostPort(host, strconv.Itoa(port))
	other := newSigner(t)
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{hp: authKey(other.PublicKey())}}

	_, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if got := sshx.Classify(err); got != "hostkey-mismatch" {
		t.Errorf("Classify = %q (err=%v), esperava hostkey-mismatch", got, err)
	}
}

func TestClassifyAuth(t *testing.T) {
	cs := newSigner(t)
	authorized := newSigner(t) // servidor só autoriza esta chave
	addr, hostKey := sshtest.Start(t, authorized.PublicKey(), execFn)
	host, port := splitAddr(t, addr)
	hp := net.JoinHostPort(host, strconv.Itoa(port))
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{hp: authKey(hostKey)}}

	_, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if got := sshx.Classify(err); got != "auth" {
		t.Errorf("Classify = %q (err=%v), esperava auth", got, err)
	}
}

func TestClassifyRefused(t *testing.T) {
	cs := newSigner(t)
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{}}
	_, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: "127.0.0.1", Port: 1})
	if got := sshx.Classify(err); got != "refused" {
		t.Errorf("Classify = %q (err=%v), esperava refused", got, err)
	}
}

func TestClassifyTimeout(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			t.Cleanup(func() { c.Close() }) // aceita e nunca fala
		}
	}()
	host, port := splitAddr(t, ln.Addr().String())
	cs := newSigner(t)
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{}, Timeout: 200 * time.Millisecond}

	_, err = d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if got := sshx.Classify(err); got != "timeout" {
		t.Errorf("Classify = %q (err=%v), esperava timeout", got, err)
	}
}

// startDualHostKeys sobe um servidor que anuncia ed25519 e ECDSA P-256.
func startDualHostKeys(t *testing.T, cs ssh.Signer) (host string, port int, ed, ec ssh.PublicKey) {
	t.Helper()
	_, edPriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	edSigner, err := ssh.NewSignerFromKey(edPriv)
	if err != nil {
		t.Fatal(err)
	}
	ecPriv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	ecSigner, err := ssh.NewSignerFromKey(ecPriv)
	if err != nil {
		t.Fatal(err)
	}
	srv := sshtest.StartServerWithHostKeys(t, cs.PublicKey(), execFn, ecSigner, edSigner)
	host, port = splitAddr(t, srv.Addr)
	return host, port, edSigner.PublicKey(), ecSigner.PublicKey()
}

func TestPrefersEd25519WhenUnpinned(t *testing.T) {
	cs := newSigner(t)
	host, port, _, _ := startDualHostKeys(t, cs)
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{}}

	_, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	var hke *sshx.HostKeyError
	if !errors.As(err, &hke) {
		t.Fatalf("erro = %T %v, esperava *HostKeyError", err, err)
	}
	pub, _, _, _, perr := ssh.ParseAuthorizedKey([]byte(hke.Key))
	if perr != nil {
		t.Fatalf("ParseAuthorizedKey: %v", perr)
	}
	if pub.Type() != ssh.KeyAlgoED25519 {
		t.Errorf("tipo da host key = %q, esperava %q", pub.Type(), ssh.KeyAlgoED25519)
	}
}

func TestPinnedEcdsaStillAccepted(t *testing.T) {
	cs := newSigner(t)
	host, port, _, ec := startDualHostKeys(t, cs)
	hp := net.JoinHostPort(host, strconv.Itoa(port))
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{hp: authKey(ec)}}

	c, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if err != nil {
		t.Fatalf("Dial com ECDSA fixada: %v (Classify=%q)", err, sshx.Classify(err))
	}
	c.Close()
}

func TestPinnedEd25519Accepted(t *testing.T) {
	cs := newSigner(t)
	host, port, ed, _ := startDualHostKeys(t, cs)
	hp := net.JoinHostPort(host, strconv.Itoa(port))
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{hp: authKey(ed)}}

	c, err := d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if err != nil {
		t.Fatalf("Dial com ed25519 fixada: %v (Classify=%q)", err, sshx.Classify(err))
	}
	c.Close()
}

func TestPinnedTypeAbsentIsMismatch(t *testing.T) {
	cs := newSigner(t)
	addr, _ := sshtest.Start(t, cs.PublicKey(), execFn) // só ed25519
	host, port := splitAddr(t, addr)
	hp := net.JoinHostPort(host, strconv.Itoa(port))
	ecPriv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	ecSigner, err := ssh.NewSignerFromKey(ecPriv)
	if err != nil {
		t.Fatal(err)
	}
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{hp: authKey(ecSigner.PublicKey())}}

	_, err = d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	if got := sshx.Classify(err); got != "hostkey-mismatch" {
		t.Errorf("Classify = %q (err=%v), esperava hostkey-mismatch", got, err)
	}
}

func TestRSAOnlyHostKeyIsHostKeyError(t *testing.T) {
	cs := newSigner(t)
	rsaPriv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	base, err := ssh.NewSignerFromKey(rsaPriv)
	if err != nil {
		t.Fatal(err)
	}
	alg, ok := base.(ssh.AlgorithmSigner)
	if !ok {
		t.Fatal("signer RSA não é AlgorithmSigner")
	}
	// Servidor que anuncia só ssh-rsa (SHA-1).
	only, err := ssh.NewSignerWithAlgorithms(alg, []string{ssh.KeyAlgoRSA})
	if err != nil {
		t.Fatal(err)
	}
	srv := sshtest.StartServerWithHostKeys(t, cs.PublicKey(), execFn, only)
	host, port := splitAddr(t, srv.Addr)
	d := &sshx.Dialer{Signer: cs, HostKeys: fakeKeys{}}

	_, err = d.Dial(context.Background(), sshx.Target{User: "u", Host: host, Port: port})
	var hke *sshx.HostKeyError
	if !errors.As(err, &hke) {
		t.Fatalf("erro = %T %v, esperava *HostKeyError", err, err)
	}
	if got := sshx.Classify(err); got != "hostkey-unknown" {
		t.Errorf("Classify = %q, esperava hostkey-unknown", got)
	}
}
