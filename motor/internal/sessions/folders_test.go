package sessions

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"pier/internal/registry"
	"pier/internal/store"
)

// folderFixture: máquina "a" com as pastas dadas e máquina "b" vazia.
func folderFixture(t *testing.T, folders ...registry.Folder) *fixture {
	t.Helper()
	fx := newFixtureWith(t, []store.Alias{
		{Name: "a", User: "u", Host: "a", Port: 22, Order: 0},
		{Name: "b", User: "u", Host: "b", Port: 22, Order: 1},
	}, nil)
	fx.fake.seedFolders(t, "a", folders...)
	return fx
}

func folderIDs(fs []registry.Folder) string {
	var ids []string
	for _, f := range fs {
		ids = append(ids, f.ID)
	}
	return strings.Join(ids, " ")
}

func TestCreateFolderTwiceReturnsExisting(t *testing.T) {
	fx := folderFixture(t)
	ctx := context.Background()
	ws, created, err := fx.svc.CreateFolder(ctx, "a", "/p", "p")
	if err != nil || !created || ws.Alias != "a" || ws.Dir != "/p" || ws.Label != "p" || ws.ID == "" {
		t.Fatalf("primeira criação = %+v, %v, %v; quer pasta em a, created true", ws, created, err)
	}
	again, created, err := fx.svc.CreateFolder(ctx, "a", "/p", "outro nome")
	if err != nil || created || again.ID != ws.ID {
		t.Fatalf("segunda criação = %+v, %v, %v; quer a mesma pasta, created false", again, created, err)
	}
	if f := fx.fake.file(t, "a"); len(f.Folders) != 1 {
		t.Fatalf("registro com %d pastas, quer 1", len(f.Folders))
	}
	if _, ok := fx.svc.indexed(ws.ID); !ok {
		t.Fatal("pasta criada ausente do índice")
	}
}

// Pasta legada de mesmo Dir ainda no store: criar a mesma Dir devolve a pasta migrada, não duplica.
func TestCreateFolderMergesLegacySameDir(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	ws, created, err := fx.svc.CreateFolder(context.Background(), "a", "/p", "p")
	if err != nil || created || ws.ID != "w1" {
		t.Fatalf("criação = %+v, %v, %v; quer w1 existente, created false", ws, created, err)
	}
	if n := len(fx.svc.Store.Get().Workspaces); n != 0 {
		t.Fatalf("store ainda tem %d legados, quer 0", n)
	}
}

func TestUpdateFolderLabelAndDir(t *testing.T) {
	fx := folderFixture(t, registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	ctx := context.Background()
	novo := "novo"
	ws, err := fx.svc.UpdateFolder(ctx, "f1", &novo, nil)
	if err != nil || ws.Label != "novo" || ws.Dir != "/p" {
		t.Fatalf("troca de label = %+v, %v; quer label novo e dir /p", ws, err)
	}
	dir := "/q"
	ws, err = fx.svc.UpdateFolder(ctx, "f1", nil, &dir)
	if err != nil || ws.Label != "novo" || ws.Dir != "/q" {
		t.Fatalf("troca de dir = %+v, %v; quer dir /q e label mantido", ws, err)
	}
	if f := fx.fake.file(t, "a"); f.Folders[0].Label != "novo" || f.Folders[0].Dir != "/q" {
		t.Fatalf("registro = %+v, quer novo/q", f.Folders[0])
	}
}

func TestUpdateFolderDirWithOpenSessionIsConflict(t *testing.T) {
	fx := folderFixture(t, registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	ctx := context.Background()
	s, err := fx.svc.Create(ctx, "f1", "", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	dir := "/q"
	_, err = fx.svc.UpdateFolder(ctx, "f1", nil, &dir)
	const msg = "há tarefas abertas nesta pasta; encerre ou arquive antes de mudar"
	if !errors.Is(err, ErrConflict) || err.Error() != msg {
		t.Fatalf("erro = %v, quer ErrConflict com a mensagem da pasta aberta", err)
	}
	if f := fx.fake.file(t, "a"); f.Folders[0].Dir != "/p" {
		t.Fatalf("pasta mudou apesar do conflito: %q", f.Folders[0].Dir)
	}
	if err := fx.svc.Archive(ctx, "f1", s.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := fx.svc.UpdateFolder(ctx, "f1", nil, &dir); err != nil {
		t.Fatalf("depois de arquivar, troca de dir = %v, quer nil", err)
	}
}

func TestUpdateFolderDuplicateDirIsConflict(t *testing.T) {
	fx := folderFixture(t,
		registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0},
		registry.Folder{ID: "f2", Label: "q", Dir: "/q", Order: 1})
	dir := "/q"
	_, err := fx.svc.UpdateFolder(context.Background(), "f1", nil, &dir)
	if !errors.Is(err, ErrConflict) || err.Error() != "essa pasta já está no menu" {
		t.Fatalf("erro = %v, quer ErrConflict com 'essa pasta já está no menu'", err)
	}
}

func TestDeleteFolderKeepsSessions(t *testing.T) {
	fx := folderFixture(t, registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	ctx := context.Background()
	s, err := fx.svc.Create(ctx, "f1", "", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	if err := fx.svc.DeleteFolder(ctx, "f1"); err != nil {
		t.Fatalf("DeleteFolder = %v", err)
	}
	if n := len(fx.fake.entries(t, "a")); n != 1 {
		t.Fatalf("registro tem %d sessões, quer 1: apagar a pasta não apaga a sessão", n)
	}
	if _, ok := fx.svc.indexed("f1"); ok {
		t.Fatal("pasta apagada continua no índice")
	}
	for _, v := range fx.list() {
		if v.Workspace.ID == "f1" {
			t.Fatal("pasta apagada aparece na listagem")
		}
	}
	if _, _, err := fx.svc.Attach(ctx, "f1", s.ID, false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Attach na pasta apagada = %v, quer ErrNotFound", err)
	}
}

// Uma listagem que leu o registro antes de a pasta ser apagada não pode pôr a pasta de volta no
// índice quando termina. A leitura é segurada logo depois de ler (snapGate), e o apagar roda nesse
// meio-tempo.
func TestDeleteFolderSurvivesOlderListing(t *testing.T) {
	fx := folderFixture(t, registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	ctx := context.Background()
	fx.list() // índice com f1

	read := make(chan struct{}, 1)
	gate := make(chan struct{})
	fx.fake.with("a", func(m *fakeMachine) { m.snapRead, m.snapGate = read, gate })
	done := make(chan error, 1)
	go func() {
		_, err := fx.svc.List(ctx)
		done <- err
	}()
	select {
	case <-read:
	case <-time.After(5 * time.Second):
		t.Fatal("a listagem não leu o registro")
	}

	if err := fx.svc.DeleteFolder(ctx, "f1"); err != nil {
		t.Fatalf("DeleteFolder com a listagem parada = %v", err)
	}
	close(gate)
	if err := <-done; err != nil {
		t.Fatalf("List = %v", err)
	}
	if _, ok := fx.svc.indexed("f1"); ok {
		t.Fatal("a listagem anterior à exclusão trouxe f1 de volta ao índice")
	}
}

func TestMoveFolderPlusTwo(t *testing.T) {
	fx := folderFixture(t,
		registry.Folder{ID: "fa", Label: "a", Dir: "/a", Order: 0},
		registry.Folder{ID: "fb", Label: "b", Dir: "/b", Order: 1},
		registry.Folder{ID: "fc", Label: "c", Dir: "/c", Order: 2})
	fx.fake.seedFolders(t, "b", registry.Folder{ID: "fx", Label: "x", Dir: "/x", Order: 0})
	if err := fx.svc.MoveFolder(context.Background(), "fa", 2); err != nil {
		t.Fatalf("MoveFolder = %v", err)
	}
	var got []string
	for _, v := range fx.list() {
		if v.Workspace.Alias == "a" {
			got = append(got, v.Workspace.ID)
		}
	}
	if strings.Join(got, " ") != "fb fc fa" {
		t.Fatalf("ordem = %v, quer fb fc fa", got)
	}
	if f := fx.fake.file(t, "b"); len(f.Folders) != 1 || f.Folders[0].Order != 0 {
		t.Fatalf("pasta de outra máquina mudou: %+v", f.Folders)
	}
}

func TestMoveFolderOutOfRangeIsInvalid(t *testing.T) {
	fx := folderFixture(t,
		registry.Folder{ID: "fa", Label: "a", Dir: "/a", Order: 0},
		registry.Folder{ID: "fb", Label: "b", Dir: "/b", Order: 1})
	ctx := context.Background()
	if err := fx.svc.MoveFolder(ctx, "fa", -1); !errors.Is(err, ErrInvalidMove) {
		t.Fatalf("subir a primeira = %v, quer ErrInvalidMove", err)
	}
	if err := fx.svc.MoveFolder(ctx, "fa", 0); !errors.Is(err, ErrInvalidMove) {
		t.Fatalf("delta 0 = %v, quer ErrInvalidMove", err)
	}
	if f := fx.fake.file(t, "a"); folderIDs(f.Folders) != "fa fb" {
		t.Fatalf("ordem mudou apesar do erro: %s", folderIDs(f.Folders))
	}
}

func TestFoldersListsEveryMachine(t *testing.T) {
	fx := folderFixture(t, registry.Folder{ID: "fa", Label: "a", Dir: "/a", Order: 0})
	fx.fake.seedFolders(t, "b", registry.Folder{ID: "fb", Label: "b", Dir: "/b", Order: 0})
	got, err := fx.svc.Folders(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].ID != "fa" || got[1].ID != "fb" {
		t.Fatalf("Folders = %+v, quer fa (máquina a) e fb (máquina b)", got)
	}
}

// Legada w1 só no store. A listagem L lê o registro e para antes de migrar (snapGate). Enquanto
// isso a pasta é apagada (DeleteFolder migra w1 e a apaga). Quando L segue, não pode pôr w1 de
// volta no registro com a legada que ela leu antes.
func TestLegacyListingDoesNotResurrectDeletedFolder(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	ctx := context.Background()

	read := make(chan struct{}, 1)
	gate := make(chan struct{})
	fx.fake.with("a", func(m *fakeMachine) { m.snapRead, m.snapGate = read, gate })
	done := make(chan error, 1)
	go func() {
		_, err := fx.svc.List(ctx)
		done <- err
	}()
	select {
	case <-read:
	case <-time.After(5 * time.Second):
		t.Fatal("a listagem não leu o registro")
	}

	if err := fx.svc.DeleteFolder(ctx, "w1"); err != nil {
		t.Fatalf("DeleteFolder com a listagem parada = %v", err)
	}
	close(gate)
	if err := <-done; err != nil {
		t.Fatalf("List = %v", err)
	}
	if f := fx.fake.file(t, "a"); len(f.Folders) != 0 {
		t.Fatalf("registro = %+v; a pasta apagada voltou", f.Folders)
	}
	if n := len(fx.svc.Store.Get().Workspaces); n != 0 {
		t.Fatalf("store ainda tem %d legados, quer 0", n)
	}
}
