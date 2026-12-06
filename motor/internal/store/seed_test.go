package store

import (
	"crypto/ed25519"
	"crypto/rand"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
)

// testKeyLine gera uma linha authorized_keys válida (ed25519) para os testes.
func testKeyLine(t *testing.T) string {
	t.Helper()
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	sp, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(ssh.MarshalAuthorizedKey(sp)))
}

func openTest(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func seedJSON(key string) []byte {
	return []byte(`{
	  "aliases":[{"name":"ryzen","user":"u","host":"100.1.2.3","port":22}],
	  "workspaces":[{"alias":"ryzen","dir":"/home/u/app"}],
	  "launchers":[{"name":"claude","cmd":"claude","resume":"claude --continue"}],
	  "hostKeys":[{"hostPort":"100.1.2.3:022","key":"` + key + `"}]
	}`)
}

// Primeira execução: aplica aliases, workspaces, lançadores e host keys (porta normalizada),
// marca SeedApplied e a host key do seed é a que o Lookup devolve.
func TestSeedAppliesOnceOnEmptyState(t *testing.T) {
	st := openTest(t)
	key := testKeyLine(t)
	if err := st.ApplySeed(seedJSON(key)); err != nil {
		t.Fatal(err)
	}
	s := st.Get()
	if !s.SeedApplied || len(s.Aliases) != 1 || len(s.Workspaces) != 1 {
		t.Fatalf("estado = %+v, quer seed aplicado", s)
	}
	if len(s.Workspaces) == 1 && s.Workspaces[0].ID == "" {
		t.Fatal("workspace do seed sem ID")
	}
	got, ok := st.Lookup("100.1.2.3:22")
	if !ok || got != key {
		t.Fatalf("Lookup = %q, %v; quer a host key do seed", got, ok)
	}
	// Segunda chamada, com outro conteúdo: não reaplica.
	if err := st.ApplySeed([]byte(`{"aliases":[{"name":"outro","user":"u","host":"h","port":22}]}`)); err != nil {
		t.Fatal(err)
	}
	if n := len(st.Get().Aliases); n != 1 {
		t.Fatalf("aliases = %d; seed reaplicado", n)
	}
}

// Decidido uma vez, o seed não volta nem depois que o usuário apaga tudo.
func TestSeedNeverReappliesAfterUserWipe(t *testing.T) {
	st := openTest(t)
	if err := st.ApplySeed(seedJSON(testKeyLine(t))); err != nil {
		t.Fatal(err)
	}
	if err := st.Update(func(s *State) error {
		s.Aliases, s.Workspaces, s.HostKeys = nil, nil, nil
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.ApplySeed(seedJSON(testKeyLine(t))); err != nil {
		t.Fatal(err)
	}
	s := st.Get()
	if len(s.Aliases) != 0 || len(s.Workspaces) != 0 || len(s.HostKeys) != 0 {
		t.Fatalf("seed voltou depois de apagado: %+v", s)
	}
}

// State com dados (instalação anterior): o seed não entra por cima, mas fica decidido.
func TestSeedNotAppliedOverExistingState(t *testing.T) {
	st := openTest(t)
	if err := st.Update(func(s *State) error {
		s.Aliases = []Alias{{Name: "meu", User: "u", Host: "h", Port: 22}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.ApplySeed(seedJSON(testKeyLine(t))); err != nil {
		t.Fatal(err)
	}
	s := st.Get()
	if len(s.Aliases) != 1 || s.Aliases[0].Name != "meu" || len(s.Workspaces) != 0 || len(s.HostKeys) != 0 {
		t.Fatalf("seed entrou sobre estado existente: %+v", s)
	}
	if !s.SeedApplied {
		t.Fatal("seed não ficou decidido sobre estado existente")
	}
}

// A marca persiste em disco: reabrir o state não reaplica.
func TestSeedFlagPersists(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	st, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.ApplySeed(seedJSON(testKeyLine(t))); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if !again.Get().SeedApplied {
		t.Fatal("SeedApplied não foi gravado")
	}
}

// Seed inválido: erro claro e nada gravado (o state continua sem a marca).
func TestSeedInvalidIsErrorAndWritesNothing(t *testing.T) {
	key := testKeyLine(t)
	cases := map[string]struct {
		data string
		want string
	}{
		"campo desconhecido": {`{"alias":[]}`, "seed inválido"},
		"JSON quebrado":      {`{"aliases":[`, "seed inválido"},
		"host key ruim":      {`{"hostKeys":[{"hostPort":"h:22","key":"lixo"}]}`, "chave SSH inválida"},
		"porta ruim":         {`{"hostKeys":[{"hostPort":"h:0","key":"` + key + `"}]}`, "porta inválida"},
		"dir relativo":       {`{"aliases":[{"name":"a","user":"u","host":"h","port":22}],"workspaces":[{"alias":"a","dir":"relativo"}]}`, "dir precisa ser absoluto"},
		"chaves repetidas":   {`{"hostKeys":[{"hostPort":"h:22","key":"` + key + `"},{"hostPort":"h:22","key":"` + testKeyLine(t) + `"}]}`, "repetida"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			st := openTest(t)
			err := st.ApplySeed([]byte(c.data))
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, quer conter %q", err, c.want)
			}
			s := st.Get()
			if s.SeedApplied || len(s.Aliases) != 0 || len(s.HostKeys) != 0 {
				t.Fatalf("seed inválido gravou algo: %+v", s)
			}
		})
	}
}
