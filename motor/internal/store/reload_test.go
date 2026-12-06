package store

import (
	"os"
	"testing"
	"time"
)

// Duas instâncias do mesmo arquivo (como o `pier token` e o `pier serve`) enxergam as
// escritas uma da outra.
func TestTwoStoresSeeEachOthersWrites(t *testing.T) {
	path := tempStatePath(t)
	a, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	b, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.Update(func(st *State) error {
		st.Aliases = append(st.Aliases, Alias{Name: "b1", User: "u", Host: "h", Port: 22})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if got := a.Get().Aliases; len(got) != 1 || got[0].Name != "b1" {
		t.Fatalf("A.Get() após escrita de B = %v, quer [b1]", got)
	}
	if err := a.Update(func(st *State) error {
		st.Aliases = append(st.Aliases, Alias{Name: "a1", User: "u", Host: "h", Port: 22})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if got := b.Get().Aliases; len(got) != 2 {
		t.Fatalf("B.Get() após Update de A = %v, quer as duas entradas", got)
	}
}

// Update de A não pode apagar o que B gravou depois da abertura de A.
func TestUpdateDoesNotEraseOtherWriterChanges(t *testing.T) {
	path := tempStatePath(t)
	a, _ := Open(path)
	b, _ := Open(path)
	if err := b.Update(func(st *State) error {
		st.Tokens = append(st.Tokens, Token{Label: "celular", Hash: "abc", Created: time.Now()})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := a.Update(func(st *State) error {
		st.Launchers = append(st.Launchers, Launcher{Name: "x", Cmd: "x"})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := reopened.Get().Tokens; len(got) != 1 || got[0].Label != "celular" {
		t.Fatalf("token apagado pelo Update de A: %v", got)
	}
}

// O lock de processo some ao fim de Update.
func TestUpdateReleasesLock(t *testing.T) {
	path := tempStatePath(t)
	s, _ := Open(path)
	if err := s.Update(func(*State) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path + ".lock"); !os.IsNotExist(err) {
		t.Fatalf("lock ainda existe depois de Update (stat: %v)", err)
	}
}

// Um lock velho (processo morto no meio de um Update) não trava o motor para sempre.
func TestUpdateBreaksStaleLock(t *testing.T) {
	path := tempStatePath(t)
	s, _ := Open(path)
	lock := path + ".lock"
	if err := os.WriteFile(lock, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(lock, old, old); err != nil {
		t.Fatal(err)
	}
	if err := s.Update(func(*State) error { return nil }); err != nil {
		t.Fatalf("Update com lock velho: %v", err)
	}
}

// Se o rename falha, o temporário não sobra no disco.
func TestSaveRemovesTmpWhenRenameFails(t *testing.T) {
	path := tempStatePath(t)
	s, _ := Open(path)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o700); err != nil { // o rename sobre um diretório falha
		t.Fatal(err)
	}
	if err := s.save(State{Version: 1}); err == nil {
		t.Fatal("save sobre um diretório deveria falhar")
	}
	if _, err := os.Stat(path + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("state.json.tmp sobrou após falha (stat: %v)", err)
	}
}
