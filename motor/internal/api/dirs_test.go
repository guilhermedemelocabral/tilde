package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"pier/internal/dirs"
	"pier/internal/store"
)

// fakeDirs é um ListDirs sem máquinas por trás: devolve res, err e registra a chamada.
type fakeDirs struct {
	res         dirs.Listing
	err         error
	calls       int
	alias, path string
	deadline    bool
}

func (f *fakeDirs) list(ctx context.Context, alias, p string) (dirs.Listing, error) {
	f.calls++
	f.alias, f.path = alias, p
	_, f.deadline = ctx.Deadline()
	return f.res, f.err
}

func seedAliasRyzen(e *env) {
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "100.64.0.2", Port: 22}}
	})
}

func TestListDirsRoute(t *testing.T) {
	res := dirs.Listing{Path: "/home/u", Parent: "/home", Dirs: []string{"a b"}}
	fake := &fakeDirs{res: res}
	e := newEnvWith(t, func(d *Deps) { d.ListDirs = fake.list })
	seedAliasRyzen(e)

	rec := e.call("GET", "/api/aliases/ryzen/dirs?path=~%2Fa%20b", "")
	wantStatus(t, rec, http.StatusOK)
	var got dirs.Listing
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("corpo inválido: %v (%s)", err, rec.Body.String())
	}
	if !reflect.DeepEqual(got, res) {
		t.Fatalf("corpo = %+v, quer %+v", got, res)
	}
	if fake.alias != "ryzen" || fake.path != "~/a b" {
		t.Fatalf("ListDirs recebeu alias %q path %q, quer ryzen e ~/a b", fake.alias, fake.path)
	}
	if !fake.deadline {
		t.Fatal("ctx de ListDirs sem prazo")
	}
}

func TestListDirsDefaultsToHome(t *testing.T) {
	fake := &fakeDirs{res: dirs.Listing{Path: "/home/u", Dirs: []string{}}}
	e := newEnvWith(t, func(d *Deps) { d.ListDirs = fake.list })
	seedAliasRyzen(e)

	wantStatus(t, e.call("GET", "/api/aliases/ryzen/dirs", ""), http.StatusOK)
	if fake.path != "~" {
		t.Fatalf("path = %q, quer ~", fake.path)
	}
	fake2 := &fakeDirs{res: dirs.Listing{Path: "/home/u", Dirs: []string{}}}
	e2 := newEnvWith(t, func(d *Deps) { d.ListDirs = fake2.list })
	seedAliasRyzen(e2)
	wantStatus(t, e2.call("GET", "/api/aliases/ryzen/dirs?path=", ""), http.StatusOK)
	if fake2.path != "~" {
		t.Fatalf("path vazio = %q, quer ~", fake2.path)
	}
}

func TestListDirsUnknownAlias(t *testing.T) {
	fake := &fakeDirs{}
	e := newEnvWith(t, func(d *Deps) { d.ListDirs = fake.list })
	msg := wantError(t, e.call("GET", "/api/aliases/nope/dirs", ""), http.StatusNotFound, "not_found")
	if msg != "máquina desconhecida: nope" {
		t.Fatalf("mensagem = %q", msg)
	}
	if fake.calls != 0 {
		t.Fatalf("ListDirs chamado %d vez(es) para alias desconhecido", fake.calls)
	}
}

func TestListDirsErrors(t *testing.T) {
	const p = "/home/u/x"
	cases := []struct {
		name    string
		err     error
		status  int
		code    string
		message string
	}{
		{"bad path", fmt.Errorf("%w: x", dirs.ErrBadPath), 400, "invalid",
			"caminho inválido: use / ou ~ no começo"},
		{"not found", fmt.Errorf("%w: x", dirs.ErrNotFound), 404, "not_found",
			"pasta não encontrada em ryzen: " + p},
		{"not dir", fmt.Errorf("%w: x", dirs.ErrNotDir), 400, "invalid",
			"não é uma pasta: " + p},
		{"denied", fmt.Errorf("%w: x", dirs.ErrDenied), 403, "forbidden",
			"sem permissão para abrir " + p + " em ryzen"},
		{"outro", errors.New("ssh: handshake failed"), 502, "internal",
			"falha ao listar pastas em ryzen: ssh: handshake failed"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			fake := &fakeDirs{err: c.err}
			e := newEnvWith(t, func(d *Deps) { d.ListDirs = fake.list })
			seedAliasRyzen(e)
			msg := wantError(t, e.call("GET", "/api/aliases/ryzen/dirs?path="+p, ""), c.status, c.code)
			if msg != c.message {
				t.Fatalf("mensagem = %q, quer %q", msg, c.message)
			}
		})
	}
}

func TestListDirsEmptyIsArray(t *testing.T) {
	fake := &fakeDirs{res: dirs.Listing{Path: "/home/u", Parent: "/home", Dirs: nil}}
	e := newEnvWith(t, func(d *Deps) { d.ListDirs = fake.list })
	seedAliasRyzen(e)
	rec := e.call("GET", "/api/aliases/ryzen/dirs", "")
	wantStatus(t, rec, http.StatusOK)
	if !strings.Contains(rec.Body.String(), `"dirs":[]`) {
		t.Fatalf("corpo sem lista vazia: %s", rec.Body.String())
	}
}

func TestListDirsNeedsToken(t *testing.T) {
	fake := &fakeDirs{}
	e := newEnvWith(t, func(d *Deps) { d.ListDirs = fake.list })
	seedAliasRyzen(e)
	wantError(t, e.do("GET", "/api/aliases/ryzen/dirs", "", ""), http.StatusUnauthorized, "unauthorized")
}
