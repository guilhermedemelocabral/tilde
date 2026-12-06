package store

import (
	"errors"
	"testing"
)

// Um alias do documento com o nome de um alias existente e outro destino não substitui:
// o import inteiro é recusado e a lista de conflitos vem no erro.
func TestImportAliasConflictIsRefused(t *testing.T) {
	st := State{Aliases: []Alias{{"ryzen", "u1", "h", 22, 0}}}
	data := []byte(`{"aliases":[{"name":"ryzen","user":"u2","host":"h","port":22},{"name":"extra","user":"u","host":"h","port":22}]}`)
	err := ImportJSON(&st, data)
	var ce *ImportConflictError
	if !errors.As(err, &ce) {
		t.Fatalf("ImportJSON err = %v, quer ImportConflictError", err)
	}
	if len(ce.Names) != 1 || ce.Names[0] != "ryzen" {
		t.Fatalf("conflitos = %v, quer [ryzen]", ce.Names)
	}
	if len(st.Aliases) != 1 || st.Aliases[0].User != "u1" {
		t.Fatalf("estado mudou com conflito: %v", st.Aliases)
	}
}

// Lançador do import passa pela mesma regra do PUT: nome aparado e não vazio.
func TestImportLauncherNameValidated(t *testing.T) {
	st := State{}
	if err := ImportJSON(&st, []byte(`{"launchers":[{"name":"   ","cmd":"x","resume":""}]}`)); err == nil {
		t.Fatal("lançador sem nome aceito pelo import")
	}
	if err := ImportJSON(&st, []byte(`{"launchers":[{"name":"  claude ","cmd":"claude","resume":""}]}`)); err != nil {
		t.Fatal(err)
	}
	if len(st.Launchers) != 1 || st.Launchers[0].Name != "claude" {
		t.Fatalf("lançadores = %v, quer nome aparado", st.Launchers)
	}
}

// Workspaces importados entram depois do maior Order atual, na ordem de chegada.
func TestImportWorkspaceOrderAfterMax(t *testing.T) {
	st := State{
		Aliases:    []Alias{{"ryzen", "u", "h", 22, 0}},
		Workspaces: []Workspace{{ID: "a", Alias: "ryzen", Dir: "/a", Order: 0}, {ID: "b", Alias: "ryzen", Dir: "/b", Order: 5}},
	}
	data := []byte(`{"workspaces":[{"alias":"ryzen","dir":"/c","label":"c"},{"alias":"ryzen","dir":"/d","label":"d"}]}`)
	if err := ImportJSON(&st, data); err != nil {
		t.Fatal(err)
	}
	if n := len(st.Workspaces); n != 4 {
		t.Fatalf("workspaces = %d, quer 4", n)
	}
	if st.Workspaces[2].Dir != "/c" || st.Workspaces[2].Order != 6 {
		t.Fatalf("primeiro importado = %+v, quer Order 6", st.Workspaces[2])
	}
	if st.Workspaces[3].Dir != "/d" || st.Workspaces[3].Order != 7 {
		t.Fatalf("segundo importado = %+v, quer Order 7", st.Workspaces[3])
	}
}

// Dir do import passa por path.Clean: /root/app/ é o mesmo workspace que /root/app.
func TestImportNormalizesWorkspaceDir(t *testing.T) {
	st := State{
		Aliases:    []Alias{{"ryzen", "u", "h", 22, 0}},
		Workspaces: []Workspace{{ID: "a", Alias: "ryzen", Dir: "/root/app", Order: 0}},
	}
	data := []byte(`{"workspaces":[{"alias":"ryzen","dir":"/root/app/"}]}`)
	if err := ImportJSON(&st, data); err != nil {
		t.Fatal(err)
	}
	if n := len(st.Workspaces); n != 1 {
		t.Fatalf("workspaces = %d, quer 1 (dir com barra final duplicou)", n)
	}
}

func TestCleanDir(t *testing.T) {
	cases := map[string]string{"/root/app/": "/root/app", "/root/app": "/root/app", "/": "/", "/a//b/./c": "/a/b/c", "": "."}
	for in, want := range cases {
		if got := CleanDir(in); got != want {
			t.Errorf("CleanDir(%q) = %q, quer %q", in, got, want)
		}
	}
}
