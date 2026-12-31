package registry

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"pier/internal/hosts"
)

func eq(t *testing.T, got, want string) {
	t.Helper()
	if got != want {
		t.Fatalf("\ngot:  %q\nwant: %q", got, want)
	}
}

func sha(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

// fakeRunner responde às leituras (ReadCmd) com reads em ordem (repete a última)
// e às gravações (CASCmd) com casCodes em ordem: 0 = ok, outro = ExitError com esse código.
type fakeRunner struct {
	reads     [][]byte
	casCodes  []int
	readN     int
	casN      int
	lastRead  []byte
	casCmds   []string
	casInputs [][]byte
}

func (f *fakeRunner) Run(_ context.Context, _ string, cmd string, stdin []byte) ([]byte, error) {
	if cmd == ReadCmd() {
		i := f.readN
		if i >= len(f.reads) {
			i = len(f.reads) - 1
		}
		f.readN++
		f.lastRead = f.reads[i]
		return f.lastRead, nil
	}
	f.casCmds = append(f.casCmds, cmd)
	f.casInputs = append(f.casInputs, stdin)
	code := 0
	if f.casN < len(f.casCodes) {
		code = f.casCodes[f.casN]
	}
	f.casN++
	if code != 0 {
		return nil, &hosts.ExitError{Code: code}
	}
	return nil, nil
}

func TestReadCmd(t *testing.T) {
	eq(t, ReadCmd(), `cat "$HOME/.local/state/pier/sessions.json" 2>/dev/null || true`)
}

func TestParseEmpty(t *testing.T) {
	f, err := Parse(nil)
	if err != nil {
		t.Fatal(err)
	}
	if f.Version != 1 || f.Sessions != nil {
		t.Fatalf("Parse(nil) = %+v, want File{Version:1}", f)
	}
}

func TestCASCmd(t *testing.T) {
	want := `sh -c 'umask 077
d="$HOME/.local/state/pier"; f="$d/sessions.json"; mkdir -p "$d" && chmod 700 "$d"
command -v sha256sum >/dev/null || exit 4
exec 9>"$d/lock"; flock -x 9 || exit 4
cur=$(cat "$f" 2>/dev/null | sha256sum | cut -d'\'' '\'' -f1)
[ "$cur" = '\''0123456789abcdef'\'' ] || exit 3
if cat > "$f.tmp" && [ -s "$f.tmp" ] && mv "$f.tmp" "$f"; then :; else rc=$?; rm -f "$f.tmp"; exit $rc; fi'`
	eq(t, CASCmd("0123456789abcdef"), want)
}

func TestModifyCode4NoRetry(t *testing.T) {
	r := &fakeRunner{reads: [][]byte{nil}, casCodes: []int{4, 4, 4, 4, 4}}
	err := Modify(context.Background(), r, "ryzen", func(f *File) error { return nil })
	if err == nil {
		t.Fatal("err = nil")
	}
	eq(t, err.Error(), "registro: flock ou sha256sum indisponível em ryzen")
	if len(r.casCmds) != 1 {
		t.Fatalf("CAS calls = %d, want 1", len(r.casCmds))
	}
}

func TestModifyOtherExitNoRetry(t *testing.T) {
	r := &fakeRunner{reads: [][]byte{nil}, casCodes: []int{1, 1, 1}}
	err := Modify(context.Background(), r, "a", func(f *File) error { return nil })
	var ee *hosts.ExitError
	if !errors.As(err, &ee) || ee.Code != 1 {
		t.Fatalf("err = %v, want ExitError{Code:1}", err)
	}
	if len(r.casCmds) != 1 {
		t.Fatalf("CAS calls = %d, want 1", len(r.casCmds))
	}
}

func TestModifyWritesEmptySessionsAsArray(t *testing.T) {
	r := &fakeRunner{reads: [][]byte{nil}, casCodes: []int{0}}
	err := Modify(context.Background(), r, "a", func(f *File) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	eq(t, string(r.casInputs[0]), "{\n  \"version\": 2,\n  \"folders\": [],\n  \"sessions\": []\n}\n")
}

func TestModifyRetriesOnConflict(t *testing.T) {
	a := []byte("{\"version\":1,\"sessions\":[{\"id\":\"aaaaaaaa\"}]}\n")
	b := []byte("{\"version\":1,\"sessions\":[{\"id\":\"bbbbbbbb\"}]}\n")
	r := &fakeRunner{reads: [][]byte{a, b}, casCodes: []int{3, 0}}

	calls := 0
	err := Modify(context.Background(), r, "a", func(f *File) error {
		calls++
		f.Sessions = append(f.Sessions, Entry{ID: "cccccccc"})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if calls != 2 {
		t.Fatalf("fn calls = %d, want 2", calls)
	}
	if len(r.casCmds) != 2 {
		t.Fatalf("CAS calls = %d, want 2", len(r.casCmds))
	}
	if r.casCmds[0] != CASCmd(sha(a)) || r.casCmds[1] != CASCmd(sha(b)) {
		t.Fatal("CAS hash does not match the bytes read in each attempt")
	}
	got, err := Parse(r.casInputs[1])
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Sessions) != 2 || got.Sessions[0].ID != "bbbbbbbb" || got.Sessions[1].ID != "cccccccc" {
		t.Fatalf("written = %+v, want parte de B", got.Sessions)
	}
}

func TestModifyGivesUpAfter5(t *testing.T) {
	r := &fakeRunner{reads: [][]byte{nil}, casCodes: []int{3, 3, 3, 3, 3}}
	calls := 0
	err := Modify(context.Background(), r, "a", func(f *File) error {
		calls++
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), "conflito persistente") {
		t.Fatalf("err = %v, want conflito persistente", err)
	}
	if calls != 5 || len(r.casCmds) != 5 {
		t.Fatalf("fn=%d cas=%d, want 5 and 5", calls, len(r.casCmds))
	}
}

func TestModifyPropagatesFnError(t *testing.T) {
	boom := errors.New("boom")
	r := &fakeRunner{reads: [][]byte{nil}, casCodes: []int{0}}
	err := Modify(context.Background(), r, "a", func(f *File) error { return boom })
	if !errors.Is(err, boom) {
		t.Fatalf("err = %v, want boom", err)
	}
	if len(r.casCmds) != 0 {
		t.Fatal("grava mesmo com fn com erro")
	}
}

// Registro de versão mais nova: a escrita é recusada antes de chamar fn e antes do CAS.
// A leitura (Parse) continua funcionando e devolve os campos como estão.
func TestModifyRefusesNewerVersion(t *testing.T) {
	raw := []byte("{\"version\":3,\"sessions\":[{\"id\":\"aaaaaaaa\",\"campoNovo\":true}]}\n")
	r := &fakeRunner{reads: [][]byte{raw}, casCodes: []int{0}}
	calls := 0
	err := Modify(context.Background(), r, "a", func(f *File) error {
		calls++
		return nil
	})
	want := "registro de versão 3 mais nova que esta versão do Tilde (2); atualize o app"
	if err == nil || err.Error() != want {
		t.Fatalf("err = %v, quer %q", err, want)
	}
	if calls != 0 || len(r.casCmds) != 0 {
		t.Fatalf("fn=%d cas=%d: escreveu sobre registro mais novo", calls, len(r.casCmds))
	}
	f, err := Parse(raw)
	if err != nil || f.Version != 3 || len(f.Sessions) != 1 {
		t.Fatalf("Parse = %+v, %v; leitura deveria funcionar", f, err)
	}
}

// Versão igual à conhecida escreve normalmente.
func TestModifyAcceptsKnownVersion(t *testing.T) {
	r := &fakeRunner{reads: [][]byte{[]byte("{\"version\":1,\"sessions\":[]}\n")}, casCodes: []int{0}}
	if err := Modify(context.Background(), r, "a", func(f *File) error { return nil }); err != nil {
		t.Fatal(err)
	}
}

// Registro v1 lido e regravado sai como v2, com a lista de pastas vazia e a sessão intacta.
func TestParseV1ThenWriteV2(t *testing.T) {
	f, err := Parse([]byte(`{"version":1,"sessions":[{"id":"a1","dir":"/x","label":"shell"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	out, err := marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if !strings.Contains(s, `"version": 2`) {
		t.Fatalf("sem version 2:\n%s", s)
	}
	if !strings.Contains(s, `"folders": []`) {
		t.Fatalf("folders deveria sair []:\n%s", s)
	}
	back, err := Parse(out)
	if err != nil {
		t.Fatal(err)
	}
	if len(back.Sessions) != 1 || back.Sessions[0].ID != "a1" || back.Sessions[0].Dir != "/x" || back.Sessions[0].Label != "shell" {
		t.Fatalf("sessão alterada: %+v", back.Sessions)
	}
}

// Entrada sem título não grava os campos novos; com título, os dois aparecem e voltam iguais.
func TestTitleFieldsOmittedWhenEmpty(t *testing.T) {
	plain, err := json.Marshal(Entry{ID: "a1"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(plain), `"title"`) || strings.Contains(string(plain), `"titleManual"`) {
		t.Fatalf("campos de título sem valor no JSON: %s", plain)
	}

	in := Entry{ID: "a1", Title: "x", TitleManual: true}
	b, err := marshal(File{Sessions: []Entry{in}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"title": "x"`) || !strings.Contains(string(b), `"titleManual": true`) {
		t.Fatalf("título ausente no JSON:\n%s", b)
	}
	back, err := Parse(b)
	if err != nil {
		t.Fatal(err)
	}
	if got := back.Sessions[0]; got.Title != "x" || !got.TitleManual {
		t.Fatalf("título voltou diferente: %+v", got)
	}
}

// fn que devolve ErrNoChange: Modify não grava (só a leitura passa pelo runner).
func TestModifyNoChangeSkipsWrite(t *testing.T) {
	r := &fakeRunner{reads: [][]byte{[]byte("{\"version\":2,\"folders\":[],\"sessions\":[]}\n")}, casCodes: []int{0}}
	err := Modify(context.Background(), r, "a", func(f *File) error { return ErrNoChange })
	if err != nil {
		t.Fatalf("err = %v, quer nil", err)
	}
	if len(r.casCmds) != 0 {
		t.Fatalf("gravou %d vez(es) sem mudança", len(r.casCmds))
	}
	if r.readN != 1 {
		t.Fatalf("leituras = %d, quer 1", r.readN)
	}
}

// SetStateDir troca o diretório do registro; valores inválidos são recusados.
func TestStateDir(t *testing.T) {
	orig := StateDir
	t.Cleanup(func() { StateDir = orig })

	if err := SetStateDir(".local/state/pier-it"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(ReadCmd(), "$HOME/.local/state/pier-it/sessions.json") {
		t.Fatalf("ReadCmd = %q", ReadCmd())
	}
	if !strings.Contains(CASCmd("0123"), ".local/state/pier-it") {
		t.Fatalf("CASCmd sem o diretório novo: %q", CASCmd("0123"))
	}

	for _, bad := range []string{"a'b", "", "/abs", "a/../b", ".."} {
		if err := SetStateDir(bad); err == nil {
			t.Errorf("SetStateDir(%q) aceitou valor inválido", bad)
		} else if !strings.Contains(err.Error(), "diretório de estado inválido: "+bad) {
			t.Errorf("SetStateDir(%q) erro = %v", bad, err)
		}
	}
	// Recusa não altera o valor atual.
	if StateDir != ".local/state/pier-it" {
		t.Fatalf("StateDir mudou para %q após recusa", StateDir)
	}
}
