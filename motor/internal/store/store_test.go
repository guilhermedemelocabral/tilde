package store

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func tempStatePath(t *testing.T) string {
	t.Helper()
	return filepath.Join(t.TempDir(), "state.json")
}

func TestOpenCreatesDefaults(t *testing.T) {
	s, err := Open(tempStatePath(t))
	if err != nil {
		t.Fatal(err)
	}
	st := s.Get()
	if st.Version != 1 {
		t.Fatalf("Version = %d, want 1", st.Version)
	}
	if !reflect.DeepEqual(st.Launchers, DefaultLaunchers()) {
		t.Fatalf("Launchers = %v, want %v", st.Launchers, DefaultLaunchers())
	}
}

func TestDefaultLaunchers(t *testing.T) {
	want := []Launcher{{"claude", "claude", "claude --continue"}, {"agy", "agy", "agy --continue"},
		{"grok", "grok", "grok --continue"}, {"shell", "", ""}}
	if !reflect.DeepEqual(DefaultLaunchers(), want) {
		t.Fatalf("%v", DefaultLaunchers())
	}
}

func TestUpdatePersistsAtomically(t *testing.T) {
	path := tempStatePath(t)
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	err = s.Update(func(st *State) error {
		st.Aliases = append(st.Aliases, Alias{Name: "ryzen", User: "usuario", Host: "100.64.0.2", Port: 22})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := reopened.Get().Aliases; len(got) != 1 || got[0].Name != "ryzen" {
		t.Fatalf("Aliases after reopen = %v", got)
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("state.json.tmp still exists (stat err: %v)", err)
	}
}

func TestUpdateErrorDoesNotChangeState(t *testing.T) {
	s, err := Open(tempStatePath(t))
	if err != nil {
		t.Fatal(err)
	}
	err = s.Update(func(st *State) error {
		st.Aliases = append(st.Aliases, Alias{Name: "x"})
		return os.ErrInvalid
	})
	if err == nil {
		t.Fatal("expected error from fn")
	}
	if n := len(s.Get().Aliases); n != 0 {
		t.Fatalf("state changed after failed Update: %d aliases", n)
	}
}

func TestGetReturnsCopy(t *testing.T) {
	s, err := Open(tempStatePath(t))
	if err != nil {
		t.Fatal(err)
	}
	st := s.Get()
	st.Launchers[0].Name = "mutated"
	if s.Get().Launchers[0].Name != "claude" {
		t.Fatal("Get returned a view that shares memory with the store")
	}
}

func TestLookupHostKey(t *testing.T) {
	s, err := Open(tempStatePath(t))
	if err != nil {
		t.Fatal(err)
	}
	err = s.Update(func(st *State) error {
		st.HostKeys = append(st.HostKeys, HostKey{HostPort: "100.64.0.2:22", Key: "ssh-ed25519 AAAA"})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if key, ok := s.Lookup("100.64.0.2:22"); !ok || key != "ssh-ed25519 AAAA" {
		t.Fatalf("Lookup = %q, %v", key, ok)
	}
	if _, ok := s.Lookup("10.0.0.1:22"); ok {
		t.Fatal("Lookup found an unknown host")
	}
}

func TestNewIDIsEightHex(t *testing.T) {
	id := NewID()
	if len(id) != 8 || strings.Trim(id, "0123456789abcdef") != "" {
		t.Fatalf("NewID = %q, want 8 lowercase hex chars", id)
	}
	if NewID() == id {
		t.Fatal("NewID returned the same value twice")
	}
}

func TestValidateAlias(t *testing.T) {
	ok := Alias{"ryzen", "usuario", "100.64.0.2", 22, 0}
	if err := ValidateAlias(ok); err != nil {
		t.Fatalf("valid alias rejected: %v", err)
	}
	bad := map[string]Alias{
		"nome com maiuscula e simbolo": {"Ryzen!", "usuario", "100.64.0.2", 22, 0},
		"porta zero":                   {"ryzen", "usuario", "100.64.0.2", 0, 0},
		"usuario vazio":                {"ryzen", "", "100.64.0.2", 22, 0},
	}
	for name, a := range bad {
		if err := ValidateAlias(a); err == nil {
			t.Errorf("%s: expected error for %+v", name, a)
		}
	}
}

func TestValidateWorkspace(t *testing.T) {
	st := State{Aliases: []Alias{{"ryzen", "usuario", "100.64.0.2", 22, 0}}}
	ok := Workspace{ID: "w1", Label: "app", Alias: "ryzen", Dir: "/home/usuario/app"}
	if err := ValidateWorkspace(st, ok); err != nil {
		t.Fatalf("valid workspace rejected: %v", err)
	}
	relative := ok
	relative.Dir = "app"
	if err := ValidateWorkspace(st, relative); err == nil {
		t.Error("expected error for non-absolute dir")
	}
	unknown := ok
	unknown.Alias = "nope"
	if err := ValidateWorkspace(st, unknown); err == nil {
		t.Error("expected error for unknown alias")
	}
}

func TestMoveWorkspace(t *testing.T) {
	st := State{Workspaces: []Workspace{
		{ID: "a", Dir: "/a", Order: 0},
		{ID: "b", Dir: "/b", Order: 1},
		{ID: "c", Dir: "/c", Order: 2},
	}}
	if err := MoveWorkspace(&st, "b", -1); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, w := range st.Workspaces {
		ids = append(ids, w.ID)
	}
	if !reflect.DeepEqual(ids, []string{"b", "a", "c"}) {
		t.Fatalf("order after move = %v, want [b a c]", ids)
	}
	for i, w := range st.Workspaces {
		if w.Order != i {
			t.Fatalf("workspace %s Order = %d, want %d", w.ID, w.Order, i)
		}
	}
	if err := MoveWorkspace(&st, "a", -5); err == nil {
		t.Fatal("expected error when moving past the start")
	}
	if err := MoveWorkspace(&st, "zzz", 1); err == nil {
		t.Fatal("expected error for unknown workspace id")
	}
}

func TestExportImportRoundTrip(t *testing.T) {
	now := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	src := State{
		Version:    1,
		Aliases:    []Alias{{"ryzen", "usuario", "100.64.0.2", 22, 0}},
		Workspaces: []Workspace{{ID: "w1", Label: "app", Alias: "ryzen", Dir: "/home/usuario/app", Order: 0}},
		Launchers:  []Launcher{{"claude", "claude", "claude --continue"}},
		Tokens:     []Token{{Label: "celular", Hash: "deadbeef", Created: now}},
		HostKeys:   []HostKey{{HostPort: "100.64.0.2:22", Key: "ssh-ed25519 AAAA"}},
	}
	data, err := ExportJSON(src)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), `"tokens"`) || strings.Contains(string(data), `"hostKeys"`) {
		t.Fatalf("export leaks tokens or host keys: %s", data)
	}

	var dst State
	for i := 0; i < 2; i++ {
		if err := ImportJSON(&dst, data); err != nil {
			t.Fatal(err)
		}
	}
	if len(dst.Aliases) != 1 || dst.Aliases[0] != src.Aliases[0] {
		t.Fatalf("Aliases after import x2 = %v", dst.Aliases)
	}
	if len(dst.Workspaces) != 1 {
		t.Fatalf("Workspaces after import x2 = %d, want 1", len(dst.Workspaces))
	}
	if len(dst.Launchers) != 1 || dst.Launchers[0] != src.Launchers[0] {
		t.Fatalf("Launchers after import x2 = %v", dst.Launchers)
	}
}

// Aliases de um state antigo têm Order 0 em todos: a ordem certa é a da lista.
func TestSortedAliasesKeepsSliceOrderWhenOrdersEqual(t *testing.T) {
	st := State{Aliases: []Alias{{Name: "c"}, {Name: "a"}, {Name: "b"}}}
	var got []string
	for _, a := range SortedAliases(st) {
		got = append(got, a.Name)
	}
	if !reflect.DeepEqual(got, []string{"c", "a", "b"}) {
		t.Fatalf("SortedAliases = %v, quer [c a b]", got)
	}
}

func TestMoveAlias(t *testing.T) {
	st := State{Aliases: []Alias{
		{Name: "a", Order: 0},
		{Name: "b", Order: 1},
		{Name: "c", Order: 2},
	}}
	if err := MoveAlias(&st, "c", -2); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, a := range SortedAliases(st) {
		names = append(names, a.Name)
	}
	if !reflect.DeepEqual(names, []string{"c", "a", "b"}) {
		t.Fatalf("ordem depois de mover = %v, quer [c a b]", names)
	}
	for i, a := range SortedAliases(st) {
		if a.Order != i {
			t.Fatalf("alias %s Order = %d, quer %d", a.Name, a.Order, i)
		}
	}
	if err := MoveAlias(&st, "c", -1); err == nil {
		t.Fatal("esperava erro ao subir o primeiro")
	}
	if err := MoveAlias(&st, "zzz", 1); err == nil {
		t.Fatal("esperava erro para alias desconhecido")
	}
}

func TestCreateAliasOrderAppends(t *testing.T) {
	st := State{Aliases: []Alias{{Name: "a", Order: 0}, {Name: "b", Order: 5}}}
	AppendAlias(&st, Alias{Name: "c"})
	if got := st.Aliases[2]; got.Name != "c" || got.Order != 6 {
		t.Fatalf("alias novo = %+v, quer Name c e Order 6", got)
	}
	empty := State{}
	AppendAlias(&empty, Alias{Name: "x"})
	if empty.Aliases[0].Order != 0 {
		t.Fatalf("primeiro alias Order = %d, quer 0", empty.Aliases[0].Order)
	}
}

func TestLockFileUnlockPreservesOtherToken(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "state.json.lock")
	unlock, err := lockFile(lockPath)
	if err != nil {
		t.Fatal(err)
	}
	// Simula outro processo substituindo o lock por um token diferente.
	const other = "outro-token-de-lock"
	if err := os.WriteFile(lockPath, []byte(other), 0o600); err != nil {
		t.Fatal(err)
	}
	unlock()
	got, err := os.ReadFile(lockPath)
	if err != nil {
		t.Fatalf("unlock apagou lock de outro processo: %v", err)
	}
	if string(got) != other {
		t.Fatalf("lock alterado = %q, quer %q", got, other)
	}
}

func TestSaveLeavesNoTmpFiles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "state.json")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Update(func(st *State) error {
		st.Aliases = append(st.Aliases, Alias{Name: "a", User: "u", Host: "127.0.0.1", Port: 22})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.Contains(e.Name(), ".tmp") {
			t.Fatalf("arquivo temporário sobrou no diretório: %s", e.Name())
		}
	}
}

func TestOpenPreservesExistingState(t *testing.T) {
	path := tempStatePath(t)
	s1, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s1.Update(func(st *State) error {
		st.Aliases = append(st.Aliases, Alias{Name: "keep", User: "u", Host: "127.0.0.1", Port: 22})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := s2.Get().Aliases; len(got) != 1 || got[0].Name != "keep" {
		t.Fatalf("Open não preservou estado existente: %+v", got)
	}
}
