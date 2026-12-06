package hosts_test

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"io"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"pier/internal/hosts"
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

func execFn(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32 {
	switch cmd {
	case "echo hi":
		io.WriteString(stdout, "hi\n")
	case "fail":
		io.WriteString(stderr, "x")
		return 3
	case "slow": // termina depois de 1,5 s
		time.Sleep(1500 * time.Millisecond)
		io.WriteString(stdout, "done\n")
	}
	return 0
}

// srvDialer sobe um servidor de teste e devolve um Dialer que confia na sua host key,
// mais o destino correspondente.
func srvDialer(t *testing.T) (*sshtest.Server, *sshx.Dialer, sshx.Target) {
	t.Helper()
	return srvDialerWith(t, execFn)
}

func srvDialerWith(t *testing.T, exec func(string, io.Reader, io.Writer, io.Writer) uint32) (*sshtest.Server, *sshx.Dialer, sshx.Target) {
	t.Helper()
	cs := newSigner(t)
	srv := sshtest.StartServer(t, cs.PublicKey(), exec)
	host, p, err := net.SplitHostPort(srv.Addr)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(p)
	if err != nil {
		t.Fatal(err)
	}
	hp := net.JoinHostPort(host, p)
	d := &sshx.Dialer{
		Signer:   cs,
		HostKeys: fakeKeys{hp: strings.TrimSpace(string(ssh.MarshalAuthorizedKey(srv.HostKey)))},
	}
	return srv, d, sshx.Target{User: "u", Host: host, Port: port}
}

// setup sobe um servidor de teste e um pool que resolve o alias "srv" para ele.
func setup(t *testing.T) (*sshtest.Server, *hosts.Pool) {
	t.Helper()
	srv, d, target := srvDialer(t)
	resolve := func(alias string) (sshx.Target, error) {
		if alias != "srv" {
			return sshx.Target{}, errors.New("alias desconhecido")
		}
		return target, nil
	}
	p := hosts.NewPool(d, resolve)
	t.Cleanup(func() { p.Close() })
	return srv, p
}

// silentListener aceita TCP e nunca fala SSH.
func silentListener(t *testing.T) sshx.Target {
	t.Helper()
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
			t.Cleanup(func() { c.Close() })
		}
	}()
	host, p, _ := net.SplitHostPort(ln.Addr().String())
	port, _ := strconv.Atoi(p)
	return sshx.Target{User: "u", Host: host, Port: port}
}

func TestPoolReusesClient(t *testing.T) {
	srv, p := setup(t)
	for i := 0; i < 2; i++ {
		out, err := p.Run(context.Background(), "srv", "echo hi", nil)
		if err != nil {
			t.Fatalf("Run %d: %v", i, err)
		}
		if string(out) != "hi\n" {
			t.Fatalf("Run %d saida = %q", i, out)
		}
	}
	if n := srv.Conns(); n != 1 {
		t.Errorf("conexões no servidor = %d, esperava 1", n)
	}
}

func TestPoolReconnectsAfterDrop(t *testing.T) {
	srv, p := setup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("Run antes da queda: %v", err)
	}
	srv.DropConns()
	out, err := p.Run(context.Background(), "srv", "echo hi", nil)
	if err != nil {
		t.Fatalf("Run depois da queda: %v", err)
	}
	if string(out) != "hi\n" {
		t.Errorf("saida = %q", out)
	}
	if n := srv.Conns(); n != 2 {
		t.Errorf("conexões no servidor = %d, esperava 2", n)
	}
}

func TestRunExitError(t *testing.T) {
	_, p := setup(t)
	_, err := p.Run(context.Background(), "srv", "fail", nil)
	var ee *hosts.ExitError
	if !errors.As(err, &ee) {
		t.Fatalf("erro = %T %v, esperava *ExitError", err, err)
	}
	if ee.Code != 3 || ee.Stderr != "x" {
		t.Errorf("ExitError = %+v, esperava Code 3 Stderr \"x\"", ee)
	}
}

func TestOfflineAliasDoesNotBlockOthers(t *testing.T) {
	_, d, okTarget := srvDialer(t)
	deadTarget := silentListener(t)
	resolve := func(alias string) (sshx.Target, error) {
		switch alias {
		case "ok":
			return okTarget, nil
		case "dead":
			return deadTarget, nil
		}
		return sshx.Target{}, errors.New("alias desconhecido")
	}
	p := hosts.NewPool(d, resolve)
	t.Cleanup(func() { p.Close() })

	if _, err := p.Run(context.Background(), "ok", "echo hi", nil); err != nil {
		t.Fatalf("aquecimento de ok: %v", err)
	}

	deadErr := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_, err := p.Run(ctx, "dead", "echo hi", nil)
		deadErr <- err
	}()
	time.Sleep(50 * time.Millisecond) // garante que a discagem de "dead" já começou

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	start := time.Now()
	out, err := p.Run(ctx, "ok", "echo hi", nil)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("Run em ok: %v", err)
	}
	if string(out) != "hi\n" {
		t.Errorf("saida de ok = %q", out)
	}
	if elapsed > time.Second {
		t.Errorf("Run em ok levou %v; alias offline travou o pool", elapsed)
	}
	if got := sshx.Classify(<-deadErr); got != "timeout" {
		t.Errorf("Run em dead: Classify = %q, esperava timeout", got)
	}
}

func TestRunHonorsCtxOnFrozenConnection(t *testing.T) {
	srv, p := setup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("aquecimento: %v", err)
	}

	srv.Freeze()
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := p.Run(ctx, "srv", "echo hi", nil)
	elapsed := time.Since(start)
	if elapsed > time.Second {
		t.Errorf("Run congelado levou %v, esperava ~300ms", elapsed)
	}
	if got := sshx.Classify(err); got != "timeout" {
		t.Errorf("Classify = %q (err=%v), esperava timeout", got, err)
	}

	// O keepalive não recebe resposta enquanto congelado: após ~2 s a conexão cai.
	time.Sleep(2500 * time.Millisecond)
	srv.Unfreeze()
	out, err := p.Run(context.Background(), "srv", "echo hi", nil)
	if err != nil {
		t.Fatalf("Run depois de descongelar: %v", err)
	}
	if string(out) != "hi\n" {
		t.Errorf("saida = %q", out)
	}
	if n := srv.Conns(); n != 2 {
		t.Errorf("conexões = %d, esperava 2 (redial após a queda)", n)
	}
}

func TestCtxExpiryDoesNotKillSiblings(t *testing.T) {
	_, p := setup(t)

	type res struct {
		out []byte
		err error
	}
	a := make(chan res, 1)
	go func() {
		out, err := p.Run(context.Background(), "srv", "slow", nil)
		a <- res{out, err}
	}()

	stream, err := p.Attach(context.Background(), "srv", "slow", 80, 24)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	defer stream.Close()

	time.Sleep(100 * time.Millisecond)
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err = p.Run(ctx, "srv", "slow", nil)
	if got := sshx.Classify(err); got != "timeout" {
		t.Errorf("Run B: Classify = %q (err=%v), esperava timeout", got, err)
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Errorf("Run B levou %v, esperava ~200ms", elapsed)
	}

	ra := <-a
	if ra.err != nil || string(ra.out) != "done\n" {
		t.Errorf("Run A = %q, %v; esperava \"done\\n\" sem erro", ra.out, ra.err)
	}

	buf, err := io.ReadAll(stream)
	if err != nil {
		t.Errorf("ler stream: %v", err)
	}
	if !strings.Contains(string(buf), "done") {
		t.Errorf("saída do stream = %q, esperava conter \"done\"", buf)
	}
	code, err := stream.Wait()
	if err != nil || code != 0 {
		t.Errorf("Wait = %d, %v; esperava 0, nil", code, err)
	}
}

func TestOpenChannelErrorDoesNotDropClient(t *testing.T) {
	srv, p := setup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("aquecimento: %v", err)
	}

	a := make(chan error, 1)
	go func() {
		out, err := p.Run(context.Background(), "srv", "slow", nil)
		if err == nil && string(out) != "done\n" {
			err = errors.New("saida inesperada: " + string(out))
		}
		a <- err
	}()
	time.Sleep(200 * time.Millisecond)

	srv.RejectNextSessions(1)
	_, err := p.Run(context.Background(), "srv", "echo hi", nil)
	var ooe *ssh.OpenChannelError
	if !errors.As(err, &ooe) {
		t.Fatalf("Run recusado: erro = %T %v, esperava *ssh.OpenChannelError", err, err)
	}

	if err := <-a; err != nil {
		t.Errorf("Run A foi afetado pela recusa: %v", err)
	}
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("Run seguinte: %v", err)
	}
	if n := srv.Conns(); n != 1 {
		t.Errorf("conexões = %d, esperava 1 (sem redial)", n)
	}
}

// Stdin grande para um peer que congela durante o exec: a cópia de stdin trava na
// escrita. Run tem que voltar no ctx mesmo assim.
func TestRunStdinToFrozenPeerHonorsCtx(t *testing.T) {
	var srv *sshtest.Server
	exec := func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32 {
		if cmd == "freeze-read" {
			srv.Freeze()
		}
		return 0
	}
	var d *sshx.Dialer
	var target sshx.Target
	srv, d, target = srvDialerWith(t, exec)
	p := hosts.NewPool(d, func(string) (sshx.Target, error) { return target, nil })
	t.Cleanup(func() { p.Close() })

	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := p.Run(ctx, "srv", "freeze-read", make([]byte, 4<<20))
	elapsed := time.Since(start)
	if elapsed > 3*time.Second {
		t.Fatalf("Run levou %v com stdin travado; ctx de 500 ms não foi respeitado", elapsed)
	}
	if got := sshx.Classify(err); got != "timeout" {
		t.Errorf("Classify = %q (err=%v), esperava timeout", got, err)
	}
}

// Congelamento no meio do comando: Run volta no ctx, não espera a queda da conexão.
func TestRunFrozenMidCommandReturnsAtCtx(t *testing.T) {
	srv, p := setup(t)
	go func() {
		time.Sleep(100 * time.Millisecond)
		srv.Freeze()
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := p.Run(ctx, "srv", "slow", nil)
	elapsed := time.Since(start)
	if elapsed > 600*time.Millisecond {
		t.Errorf("Run congelado no meio levou %v, esperava ~300ms", elapsed)
	}
	if got := sshx.Classify(err); got != "timeout" {
		t.Errorf("Classify = %q (err=%v), esperava timeout", got, err)
	}

	// Sem resposta ao keepalive, o probe derruba a conexão em ~2 s. Depois disso,
	// com o servidor descongelado, a próxima chamada reconecta e funciona.
	time.Sleep(2500 * time.Millisecond)
	srv.Unfreeze()
	out, err := p.Run(context.Background(), "srv", "echo hi", nil)
	if err != nil {
		t.Fatalf("Run depois de descongelar: %v", err)
	}
	if string(out) != "hi\n" {
		t.Errorf("saida = %q", out)
	}
	if n := srv.Conns(); n != 2 {
		t.Errorf("conexões = %d, esperava 2 (redial)", n)
	}
}

func TestAttachUsesDedicatedConnection(t *testing.T) {
	srv, p := setup(t)
	if _, err := p.Run(context.Background(), "srv", "echo hi", nil); err != nil {
		t.Fatalf("aquecimento: %v", err)
	}
	if n := srv.Conns(); n != 1 {
		t.Fatalf("conexões após aquecimento = %d, esperava 1", n)
	}

	stream, err := p.Attach(context.Background(), "srv", "echo hi", 80, 24)
	if err != nil {
		t.Fatalf("Attach: %v", err)
	}
	if n := srv.Conns(); n != 2 {
		t.Errorf("conexões após Attach = %d, esperava 2 (conexão própria)", n)
	}
	if got := srv.ActiveConns(); got != 2 {
		t.Errorf("conexões ativas após Attach = %d, esperava 2", got)
	}

	if err := stream.Close(); err != nil {
		t.Logf("Close: %v", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for srv.ActiveConns() != 1 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if got := srv.ActiveConns(); got != 1 {
		t.Errorf("conexões ativas após Close do stream = %d, esperava 1", got)
	}

	out, err := p.Run(context.Background(), "srv", "echo hi", nil)
	if err != nil || string(out) != "hi\n" {
		t.Errorf("Run após Close do stream = %q, %v", out, err)
	}
	if n := srv.Conns(); n != 2 {
		t.Errorf("conexões = %d, esperava 2 (Run reutiliza o controle)", n)
	}
}
