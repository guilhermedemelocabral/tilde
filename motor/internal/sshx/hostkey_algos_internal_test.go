package sshx

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/rsa"
	"slices"
	"testing"

	"golang.org/x/crypto/ssh"
)

type pinKeys map[string]string

func (p pinKeys) Lookup(hostport string) (string, bool) {
	v, ok := p[hostport]
	return v, ok
}

// typedKey finge um tipo de chave (ex.: certificado RSA) para testar pinnedAlgorithms.
type typedKey struct {
	ssh.PublicKey
	typ string
}

func (k typedKey) Type() string { return k.typ }

func authLine(t *testing.T, pub ssh.PublicKey) string {
	t.Helper()
	return string(ssh.MarshalAuthorizedKey(pub))
}

func hasPrefix(got, want []string) bool {
	return len(got) >= len(want) && slices.Equal(got[:len(want)], want)
}

func TestUnpinnedAlgorithmPrefix(t *testing.T) {
	d := &Dialer{}
	got := d.hostKeyAlgorithms("127.0.0.1:22")
	want := []string{
		ssh.KeyAlgoED25519,
		ssh.KeyAlgoECDSA256,
		ssh.KeyAlgoECDSA384,
		ssh.KeyAlgoECDSA521,
		ssh.KeyAlgoRSASHA512,
		ssh.KeyAlgoRSASHA256,
	}
	if !hasPrefix(got, want) {
		t.Fatalf("prefixo = %v, esperava %v", got, want)
	}
	if !slices.Contains(got, ssh.KeyAlgoRSA) {
		t.Errorf("lista não contém %q: %v", ssh.KeyAlgoRSA, got)
	}
	if !slices.Contains(got, ssh.InsecureKeyAlgoDSA) {
		t.Errorf("lista não contém %q (padrão antigo oferecia)", ssh.InsecureKeyAlgoDSA)
	}
	for _, algo := range ssh.SupportedAlgorithms().HostKeys {
		if !slices.Contains(got, algo) {
			t.Errorf("lista não contém algoritmo suportado %q", algo)
		}
	}
	seen := map[string]bool{}
	for _, algo := range got {
		if seen[algo] {
			t.Errorf("lista tem duplicata %q: %v", algo, got)
		}
		seen[algo] = true
	}
}

func TestPinnedRSAPrefix(t *testing.T) {
	priv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	pub, err := ssh.NewPublicKey(&priv.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	d := &Dialer{HostKeys: pinKeys{"h:22": authLine(t, pub)}}
	got := d.hostKeyAlgorithms("h:22")
	want := []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA}
	if !hasPrefix(got, want) {
		t.Fatalf("prefixo = %v, esperava %v", got, want)
	}
}

func TestPinnedAlgorithmsByType(t *testing.T) {
	edPub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	ed, err := ssh.NewPublicKey(edPub)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		key  ssh.PublicKey
		want []string
	}{
		{"ed25519", ed, []string{ssh.KeyAlgoED25519}},
		{"rsa", typedKey{ed, ssh.KeyAlgoRSA}, []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA}},
		{"rsa cert", typedKey{ed, ssh.CertAlgoRSAv01}, []string{ssh.CertAlgoRSASHA512v01, ssh.CertAlgoRSASHA256v01, ssh.CertAlgoRSAv01}},
		{"ecdsa", typedKey{ed, ssh.KeyAlgoECDSA256}, []string{ssh.KeyAlgoECDSA256}},
	}
	for _, c := range cases {
		if got := pinnedAlgorithms(c.key); !slices.Equal(got, c.want) {
			t.Errorf("%s: pinnedAlgorithms = %v, esperava %v", c.name, got, c.want)
		}
	}
}
