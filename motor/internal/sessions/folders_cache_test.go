package sessions

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pier/internal/registry"
	"pier/internal/store"
)

// restartOf simula um reinício do motor: serviço novo, mesmo store, mesmo hosts e mesmo arquivo de
// cache. Nada do índice em memória sobrevive.
func restartOf(fx *fixture) *Service {
	return &Service{
		Store:        fx.svc.Store,
		Runner:       fx.fake,
		Now:          fx.clock.Now,
		NewID:        fx.svc.NewID,
		FoldersCache: fx.svc.FoldersCache,
	}
}

// cacheIDs lê o arquivo de cache e devolve, por máquina, os ids das pastas gravadas.
func cacheIDs(t *testing.T, path string) map[string][]string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ler %s: %v", path, err)
	}
	var c folderCacheFile
	if err := json.Unmarshal(raw, &c); err != nil {
		t.Fatalf("cache inválido: %v", err)
	}
	out := map[string][]string{}
	for alias, fs := range c.Machines {
		for _, fo := range fs {
			out[alias] = append(out[alias], fo.ID)
		}
	}
	return out
}

func TestOfflineMachineKeepsKnownFoldersAfterRestart(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}}, nil)
	fx.svc.FoldersCache = filepath.Join(t.TempDir(), "folders-cache.json")
	fx.fake.seedFolders(t, "a",
		registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0},
		registry.Folder{ID: "f2", Label: "q", Dir: "/q", Order: 1})
	fx.list() // máquina respondeu: o cache fica com as duas pastas

	fx.fake.with("a", func(m *fakeMachine) { m.err = errors.New("ssh: sem resposta") })
	l, err := restartOf(fx).List(context.Background())
	if err != nil {
		t.Fatalf("List depois do reinício: %v", err)
	}
	if len(l.Machines) != 1 || l.Machines[0].Error == "" {
		t.Fatalf("Machines = %+v, quer a máquina com erro", l.Machines)
	}
	if len(l.Workspaces) != 2 {
		t.Fatalf("pastas = %d, quer 2 (as conhecidas antes do reinício)", len(l.Workspaces))
	}
	for _, v := range l.Workspaces {
		if v.Error != l.Machines[0].Error {
			t.Fatalf("pasta %s Error = %q, quer o erro da máquina %q", v.Workspace.ID, v.Error, l.Machines[0].Error)
		}
	}
}

func TestFoldersCacheFollowsCreateAndDelete(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}}, nil)
	path := filepath.Join(t.TempDir(), "folders-cache.json")
	fx.svc.FoldersCache = path
	fx.fake.seedFolders(t, "a", registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	fx.list()
	if got := cacheIDs(t, path)["a"]; len(got) != 1 || got[0] != "f1" {
		t.Fatalf("cache depois da listagem = %v, quer [f1]", got)
	}

	ctx := context.Background()
	ws, created, err := fx.svc.CreateFolder(ctx, "a", "/n", "n")
	if err != nil || !created {
		t.Fatalf("CreateFolder = %v, %v; quer criada", created, err)
	}
	if got := cacheIDs(t, path)["a"]; len(got) != 2 {
		t.Fatalf("cache depois de criar = %v, quer duas pastas", got)
	}

	if err := fx.svc.DeleteFolder(ctx, ws.ID); err != nil {
		t.Fatalf("DeleteFolder: %v", err)
	}
	for _, id := range cacheIDs(t, path)["a"] {
		if id == ws.ID {
			t.Fatalf("cache ainda tem a pasta apagada %s", ws.ID)
		}
	}
}

func TestCorruptFoldersCacheIsIgnored(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}}, nil)
	path := filepath.Join(t.TempDir(), "folders-cache.json")
	if err := os.WriteFile(path, []byte("{não é json"), 0o600); err != nil {
		t.Fatal(err)
	}
	fx.svc.FoldersCache = path

	// Máquina fora do ar: o cache inválido é vazio, sem erro de listagem e sem pastas.
	fx.fake.with("a", func(m *fakeMachine) { m.err = errors.New("ssh: sem resposta") })
	l, err := fx.svc.List(context.Background())
	if err != nil {
		t.Fatalf("List com cache inválido: %v", err)
	}
	if len(l.Workspaces) != 0 {
		t.Fatalf("pastas = %d, quer 0 (cache inválido não conta)", len(l.Workspaces))
	}

	// Máquina voltou: a listagem refaz o cache, que deixa de ser inválido.
	fx.fake.with("a", func(m *fakeMachine) { m.err = nil })
	fx.fake.seedFolders(t, "a", registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	fx.list()
	if got := cacheIDs(t, path)["a"]; len(got) != 1 || got[0] != "f1" {
		t.Fatalf("cache depois de voltar = %v, quer [f1]", got)
	}
}

func TestHomeLegacyFolderBecomesTilde(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{
			{ID: "w1", Label: "A", Alias: "a", Dir: "/home/u", Order: 0},
			{ID: "w2", Label: "p", Alias: "a", Dir: "/home/u/p", Order: 1},
		})
	vs := fx.list()
	if got := viewOf(t, vs, "w1").Workspace.Label; got != "~" {
		t.Fatalf("pasta de início (rótulo %q = alias) = %q, quer ~", "A", got)
	}
	if got := viewOf(t, vs, "w2").Workspace.Label; got != "p" {
		t.Fatalf("pasta comum = %q, quer p", got)
	}
	for _, fo := range fx.fake.file(t, "a").Folders {
		if fo.ID == "w1" && fo.Label != "~" {
			t.Fatalf("registro de w1 = %q, quer ~", fo.Label)
		}
	}
}

func TestHomeLegacyFolderOfflineBecomesTilde(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "a", Alias: "a", Dir: "/home/u", Order: 0}})
	fx.fake.with("a", func(m *fakeMachine) { m.err = errors.New("ssh: sem resposta") })
	v := viewOf(t, fx.list(), "w1")
	if v.Workspace.Label != "~" {
		t.Fatalf("pasta legada offline = %q, quer ~", v.Workspace.Label)
	}
	if !strings.HasPrefix(v.Error, "sem conexão") {
		t.Fatalf("Error = %q, quer o erro de conexão", v.Error)
	}
}
