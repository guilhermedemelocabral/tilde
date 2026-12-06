// Package sshx abre conexões SSH com host key confiada e autenticação por chave.
package sshx

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

// Target é o destino de uma conexão.
type Target struct {
	User, Host string
	Port       int
}

// HostPort devolve host:porta, com colchetes para IPv6.
func (t Target) HostPort() string {
	return net.JoinHostPort(t.Host, strconv.Itoa(t.Port))
}

// HostKeys devolve a host key confiada de um host:porta, em formato authorized_keys.
type HostKeys interface {
	Lookup(hostport string) (string, bool)
}

// HostKeyError indica host key desconhecida (Mismatch=false) ou diferente da confiada (Mismatch=true).
// Key e Fingerprint são a chave do servidor agora.
type HostKeyError struct {
	HostPort    string
	Fingerprint string
	Key         string
	Mismatch    bool
}

func (e *HostKeyError) Error() string {
	if e.Mismatch {
		return fmt.Sprintf("chave da máquina %s diferente da confiada (%s)", e.HostPort, e.Fingerprint)
	}
	return fmt.Sprintf("chave da máquina %s desconhecida (%s)", e.HostPort, e.Fingerprint)
}

// Dialer abre conexões SSH autenticadas por chave.
type Dialer struct {
	Signer   ssh.Signer
	HostKeys HostKeys
	Timeout  time.Duration // zero = 10s; vale para TCP connect + handshake
}

// TestResult é o resultado de Dialer.Test.
type TestResult struct {
	Result      string
	Detail      string
	Fingerprint string
	Key         string
}

// LoadSigner lê uma chave privada OpenSSH do disco.
func LoadSigner(path string) (ssh.Signer, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ssh.ParsePrivateKey(data)
}

// Dial conecta e autentica. Erros de host key voltam como *HostKeyError.
func (d *Dialer) Dial(ctx context.Context, t Target) (*ssh.Client, error) {
	timeout := d.Timeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	hostport := t.HostPort()
	hctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var nd net.Dialer
	conn, err := nd.DialContext(hctx, "tcp", hostport)
	if err != nil {
		return nil, err
	}
	deadline, _ := hctx.Deadline()
	conn.SetDeadline(deadline)

	// Cancelamento do chamador fecha a conexão durante o handshake.
	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			conn.Close()
		case <-done:
		}
	}()

	var auth []ssh.AuthMethod
	if d.Signer != nil {
		auth = append(auth, ssh.PublicKeys(d.Signer))
	}
	cfg := &ssh.ClientConfig{
		User:              t.User,
		Auth:              auth,
		HostKeyCallback:   d.hostKeyCallback(hostport),
		HostKeyAlgorithms: d.hostKeyAlgorithms(hostport),
	}
	c, chans, reqs, err := ssh.NewClientConn(conn, hostport, cfg)
	close(done)
	if err != nil {
		conn.Close()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, err
	}
	conn.SetDeadline(time.Time{})
	return ssh.NewClient(c, chans, reqs), nil
}

// hostKeyAlgorithms ordena os tipos de host key pedidos ao servidor. Com host
// fixada, o(s) algoritmo(s) que verificam a chave fixada vêm primeiro (como o
// OpenSSH faz com known_hosts). O resto é a ordem padrão de unpinnedHostKeyAlgorithms,
// que mantém todos os tipos que o x/crypto aceita por padrão, inclusive ssh-rsa.
func (d *Dialer) hostKeyAlgorithms(hostport string) []string {
	if d.HostKeys != nil {
		if want, ok := d.HostKeys.Lookup(hostport); ok {
			if pinned, _, _, _, err := ssh.ParseAuthorizedKey([]byte(want)); err == nil {
				return mergeUnique(pinnedAlgorithms(pinned), unpinnedHostKeyAlgorithms())
			}
		}
	}
	return unpinnedHostKeyAlgorithms()
}

// unpinnedHostKeyAlgorithms é a ordem sem host fixada: ed25519, depois ECDSA,
// depois RSA-SHA2; em seguida o resto do x/crypto (certificados incluídos),
// ssh-rsa (SHA-1) e ssh-dss, que o padrão antigo oferecia.
func unpinnedHostKeyAlgorithms() []string {
	return mergeUnique(
		[]string{
			ssh.KeyAlgoED25519,
			ssh.KeyAlgoECDSA256,
			ssh.KeyAlgoECDSA384,
			ssh.KeyAlgoECDSA521,
			ssh.KeyAlgoRSASHA512,
			ssh.KeyAlgoRSASHA256,
		},
		ssh.SupportedAlgorithms().HostKeys,
		[]string{ssh.KeyAlgoRSA},
		ssh.InsecureAlgorithms().HostKeys,
	)
}

// pinnedAlgorithms devolve os algoritmos de host key que verificam a chave fixada.
func pinnedAlgorithms(k ssh.PublicKey) []string {
	switch k.Type() {
	case ssh.KeyAlgoRSA:
		return []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA}
	case ssh.CertAlgoRSAv01:
		return []string{ssh.CertAlgoRSASHA512v01, ssh.CertAlgoRSASHA256v01, ssh.CertAlgoRSAv01}
	}
	return []string{k.Type()}
}

// mergeUnique concatena as listas mantendo a primeira ocorrência de cada algoritmo.
func mergeUnique(lists ...[]string) []string {
	var out []string
	seen := map[string]bool{}
	for _, l := range lists {
		for _, algo := range l {
			if !seen[algo] {
				seen[algo] = true
				out = append(out, algo)
			}
		}
	}
	return out
}

func (d *Dialer) hostKeyCallback(hostport string) ssh.HostKeyCallback {
	return func(_ string, _ net.Addr, key ssh.PublicKey) error {
		got := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(key)))
		fp := ssh.FingerprintSHA256(key)
		var want string
		var ok bool
		if d.HostKeys != nil {
			want, ok = d.HostKeys.Lookup(hostport)
		}
		if !ok {
			return &HostKeyError{HostPort: hostport, Fingerprint: fp, Key: got}
		}
		wantKey, _, _, _, err := ssh.ParseAuthorizedKey([]byte(want))
		if err != nil || !bytes.Equal(wantKey.Marshal(), key.Marshal()) {
			return &HostKeyError{HostPort: hostport, Fingerprint: fp, Key: got, Mismatch: true}
		}
		return nil
	}
}

// Test conecta, roda `whoami` e devolve o resultado classificado.
func (d *Dialer) Test(ctx context.Context, t Target) TestResult {
	c, err := d.Dial(ctx, t)
	if err != nil {
		res := TestResult{Result: Classify(err), Detail: err.Error()}
		var hke *HostKeyError
		if errors.As(err, &hke) {
			res.Fingerprint = hke.Fingerprint
			res.Key = hke.Key
		}
		return res
	}
	defer c.Close()
	s, err := c.NewSession()
	if err != nil {
		return TestResult{Result: Classify(err), Detail: err.Error()}
	}
	defer s.Close()
	out, err := s.Output("whoami")
	if err != nil {
		return TestResult{Result: Classify(err), Detail: strings.TrimSpace(err.Error())}
	}
	return TestResult{Result: "ok", Detail: strings.TrimSpace(string(out))}
}
