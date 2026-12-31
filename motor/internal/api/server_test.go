package api

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"pier/internal/auth"
	"pier/internal/hosts"
	"pier/internal/order"
	"pier/internal/sessions"
	"pier/internal/sshx"
	"pier/internal/status"
	"pier/internal/store"

	"golang.org/x/crypto/ssh"
)

// authorizedKey gera uma chave ed25519 pública no formato authorized_keys.
func authorizedKey(t *testing.T) string {
	t.Helper()
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	sk, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(ssh.MarshalAuthorizedKey(sk)))
}

// fakeSessions é um SessionsAPI sem máquinas por trás.
type fakeSessions struct {
	machines     []sessions.Machine
	views        []sessions.WorkspaceView
	listErr      error
	createErr    error
	attachErr    error
	attachIgnore bool // o terceiro argumento de Attach
	moveErr      error
	open         bool              // a pasta antiga tem sessão aberta: trocar a pasta dá conflito
	folders      []store.Workspace // as pastas das máquinas, como o serviço as devolveria
	folderSeq    int
	invalidated  int // quantas vezes a API pediu para descartar a listagem
	// deadlines registram se o ctx recebido tinha prazo (I4).
	createDeadline  bool
	archiveDeadline bool
	createLauncher  string    // o launcher que Create recebeu
	harness         [3]string // wsID, id e launcher que SetHarness recebeu
	harnessErr      error     // o erro que SetHarness devolve
	harnessDeadline bool      // o ctx de SetHarness tinha prazo
	title           [3]string // wsID, id e título que SetTitle recebeu
	attachExtAlias  string
	attachExtName   string
	attachExtErr    error
}

func (f *fakeSessions) List(ctx context.Context) (sessions.Listing, error) {
	return sessions.Listing{Machines: f.machines, Workspaces: f.views}, f.listErr
}

// conflictMsg é um sessions.ErrConflict com a mensagem dada, como o serviço devolve.
type conflictMsg string

func (c conflictMsg) Error() string        { return string(c) }
func (c conflictMsg) Is(target error) bool { return target == sessions.ErrConflict }

func (f *fakeSessions) Folders(ctx context.Context) ([]store.Workspace, error) {
	return f.folders, nil
}

func (f *fakeSessions) folderAt(wsID string) int {
	return slices.IndexFunc(f.folders, func(w store.Workspace) bool { return w.ID == wsID })
}

func (f *fakeSessions) Folder(ctx context.Context, wsID string) (store.Workspace, error) {
	i := f.folderAt(wsID)
	if i < 0 {
		return store.Workspace{}, fmt.Errorf("pasta %q: %w", wsID, sessions.ErrNotFound)
	}
	return f.folders[i], nil
}

func (f *fakeSessions) CreateFolder(ctx context.Context, alias, dir, label string) (store.Workspace, bool, error) {
	for _, w := range f.folders {
		if w.Alias == alias && w.Dir == dir {
			return w, false, nil
		}
	}
	f.folderSeq++
	ws := store.Workspace{ID: fmt.Sprintf("f%d", f.folderSeq), Label: label, Alias: alias, Dir: dir}
	f.folders = append(f.folders, ws)
	return ws, true, nil
}

// UpdateFolder repete as duas regras de conflito do serviço (sessão aberta, dir repetida).
func (f *fakeSessions) UpdateFolder(ctx context.Context, wsID string, label, dir *string) (store.Workspace, error) {
	i := f.folderAt(wsID)
	if i < 0 {
		return store.Workspace{}, fmt.Errorf("pasta %q: %w", wsID, sessions.ErrNotFound)
	}
	cur := f.folders[i]
	if dir != nil && *dir != cur.Dir {
		if f.open {
			return store.Workspace{}, conflictMsg("há tarefas abertas nesta pasta; encerre ou arquive antes de mudar")
		}
		if slices.ContainsFunc(f.folders, func(w store.Workspace) bool { return w.ID != wsID && w.Dir == *dir }) {
			return store.Workspace{}, conflictMsg("essa pasta já está no menu")
		}
		cur.Dir = *dir
	}
	if label != nil {
		cur.Label = *label
	}
	f.folders[i] = cur
	return cur, nil
}

func (f *fakeSessions) DeleteFolder(ctx context.Context, wsID string) error {
	i := f.folderAt(wsID)
	if i < 0 {
		return fmt.Errorf("pasta %q: %w", wsID, sessions.ErrNotFound)
	}
	f.folders = slices.Delete(f.folders, i, i+1)
	return nil
}

func (f *fakeSessions) MoveFolder(ctx context.Context, wsID string, delta int) error {
	i := f.folderAt(wsID)
	if i < 0 {
		return fmt.Errorf("pasta %q: %w", wsID, sessions.ErrNotFound)
	}
	// Só as pastas da mesma máquina se movem, na ordem do menu.
	alias := f.folders[i].Alias
	var same []int // posições em f.folders das pastas dessa máquina
	for k, w := range f.folders {
		if w.Alias == alias {
			same = append(same, k)
		}
	}
	slices.SortStableFunc(same, func(a, b int) int { return f.folders[a].Order - f.folders[b].Order })
	moved, err := order.Move(same, slices.Index(same, i), delta)
	if err != nil {
		return fmt.Errorf("%v: %w", err, sessions.ErrInvalidMove)
	}
	for k, j := range moved {
		f.folders[j].Order = k
	}
	return nil
}

// seedFolder põe uma pasta na máquina do fake, com a ordem no fim das pastas dessa máquina.
func seedFolder(e *env, id, alias, dir, label string) {
	n := 0
	for _, w := range e.sess.folders {
		if w.Alias == alias {
			n++
		}
	}
	e.sess.folders = append(e.sess.folders, store.Workspace{ID: id, Label: label, Alias: alias, Dir: dir, Order: n})
}

// folder devolve a pasta do fake com esse id (zero se não existe).
func (e *env) folder(id string) store.Workspace {
	if i := e.sess.folderAt(id); i >= 0 {
		return e.sess.folders[i]
	}
	return store.Workspace{}
}

func (f *fakeSessions) Create(ctx context.Context, wsID, launcher string, cols, rows int) (sessions.Session, error) {
	_, f.createDeadline = ctx.Deadline()
	f.createLauncher = launcher
	if f.createErr != nil {
		return sessions.Session{}, f.createErr
	}
	return sessions.Session{ID: "00000001", WorkspaceID: wsID}, nil
}

func (f *fakeSessions) Archive(ctx context.Context, wsID, id string) error {
	_, f.archiveDeadline = ctx.Deadline()
	return nil
}
func (f *fakeSessions) Reopen(ctx context.Context, wsID, id string) error { return nil }
func (f *fakeSessions) End(ctx context.Context, wsID, id string) error    { return nil }
func (f *fakeSessions) Move(ctx context.Context, wsID, id string, delta int) error {
	return f.moveErr
}
func (f *fakeSessions) SetHarness(ctx context.Context, wsID, id, launcher string) error {
	_, f.harnessDeadline = ctx.Deadline()
	f.harness = [3]string{wsID, id, launcher}
	return f.harnessErr
}
func (f *fakeSessions) Invalidate() { f.invalidated++ }
func (f *fakeSessions) SetTitle(ctx context.Context, wsID, id, title string) error {
	f.title = [3]string{wsID, id, title}
	return nil
}
func (f *fakeSessions) Attach(ctx context.Context, wsID, id string, ignoreSize bool) (alias, cmd string, err error) {
	f.attachIgnore = ignoreSize
	if f.attachErr != nil {
		return "", "", f.attachErr
	}
	return "ryzen", "tmux attach", nil
}
func (f *fakeSessions) AttachExternal(ctx context.Context, alias, name string) (string, string, error) {
	f.attachExtAlias = alias
	f.attachExtName = name
	if f.attachExtErr != nil {
		return "", "", f.attachExtErr
	}
	return alias, "exec tmux -u attach-session -t '=" + name + "'", nil
}

// env é o servidor montado sobre um store temporário com um token "pc".
type env struct {
	t        *testing.T
	st       *store.Store
	h        http.Handler
	tok      string
	now      time.Time
	sess     *fakeSessions
	dirErr   error
	dirCalls int
	testRes  sshx.TestResult
	testTgt  sshx.Target

	forgot      []string // aliases passados a Forget (I3)
	dirDeadline bool     // o ctx de DirCheck tinha prazo (I4)
}

const remote = "192.0.2.1:5555"

func newEnv(t *testing.T) *env { return newEnvWith(t, nil) }

// newEnvWith monta o env; mod, se dado, ajusta os Deps antes de New.
func newEnvWith(t *testing.T, mod func(*Deps)) *env {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	tok, hash, err := auth.Mint()
	if err != nil {
		t.Fatal(err)
	}
	err = st.Update(func(s *store.State) error {
		s.Tokens = []store.Token{{Label: "pc", Hash: hash, Created: time.Now()}}
		s.HostKeys = []store.HostKey{{HostPort: "100.64.0.2:22", Key: authorizedKey(t)}}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, st: st, tok: tok, now: time.Unix(1_800_000_000, 0), sess: &fakeSessions{}}
	d := Deps{
		Store:    st,
		Sessions: e.sess,
		Test: func(ctx context.Context, tg sshx.Target) sshx.TestResult {
			e.testTgt = tg
			return e.testRes
		},
		DirCheck: func(ctx context.Context, alias, dir string) error {
			e.dirCalls++
			_, e.dirDeadline = ctx.Deadline()
			return e.dirErr
		},
		Forget: func(alias string) { e.forgot = append(e.forgot, alias) },
		Attach: func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
			return nil, errors.New("não usado nesta tarefa")
		},
		UI: fstest.MapFS{
			"index.html": {Data: []byte("<!doctype html><title>Pier</title>")},
			"app.js":     {Data: []byte("console.log(1)")},
		},
		Limiter: &auth.Limiter{Now: func() time.Time { return e.now }},
	}
	if mod != nil {
		mod(&d)
	}
	e.h = New(d)
	return e
}

// raw faz uma requisição com exatamente estes cabeçalhos, sem o Authorization automático.
func (e *env) raw(method, target string, hdr map[string]string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequest(method, target, nil)
	req.RemoteAddr = remote
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// seed altera o estado diretamente.
func (e *env) seed(fn func(*store.State)) {
	e.t.Helper()
	if err := e.st.Update(func(s *store.State) error { fn(s); return nil }); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) do(method, target, body, token string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.RemoteAddr = remote
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// call faz uma chamada autenticada com o token válido.
func (e *env) call(method, target, body string) *httptest.ResponseRecorder {
	return e.do(method, target, body, e.tok)
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, code int) {
	t.Helper()
	if rec.Code != code {
		t.Fatalf("status = %d, quer %d; corpo: %s", rec.Code, code, rec.Body.String())
	}
}

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) string {
	t.Helper()
	wantStatus(t, rec, status)
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("corpo de erro inválido: %v (%s)", err, rec.Body.String())
	}
	if body.Error.Code != code {
		t.Fatalf("code = %q, quer %q (mensagem %q)", body.Error.Code, code, body.Error.Message)
	}
	return body.Error.Message
}

func decode(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("JSON inválido: %v (%s)", err, rec.Body.String())
	}
}

func TestHealthNoAuth(t *testing.T) {
	e := newEnv(t)
	rec := e.do("GET", "/api/health", "", "")
	wantStatus(t, rec, 200)
	if got := strings.TrimSpace(rec.Body.String()); got != `{"ok":true}` {
		t.Fatalf("corpo = %s", got)
	}
}

func TestMissingTokenIs401(t *testing.T) {
	e := newEnv(t)
	rec := e.do("GET", "/api/aliases", "", "")
	wantError(t, rec, 401, "unauthorized")
}

func TestSixthBadTokenIs429(t *testing.T) {
	e := newEnv(t)
	for i := 0; i < 5; i++ {
		wantError(t, e.do("GET", "/api/aliases", "", "errado"), 401, "unauthorized")
	}
	wantError(t, e.do("GET", "/api/aliases", "", "errado"), 429, "rate_limited")
	// Bloqueado é bloqueado: nem o token certo passa antes de a janela fechar.
	wantError(t, e.call("GET", "/api/aliases", ""), 429, "rate_limited")
	e.now = e.now.Add(61 * time.Second)
	wantStatus(t, e.call("GET", "/api/aliases", ""), 200)
}

func TestEmptyAliasesIsArray(t *testing.T) {
	e := newEnv(t)
	rec := e.call("GET", "/api/aliases", "")
	wantStatus(t, rec, 200)
	if got := strings.TrimSpace(rec.Body.String()); got != `{"aliases":[]}` {
		t.Fatalf("corpo = %s, quer {\"aliases\":[]}", got)
	}
}

func TestEmptyListsAreArrays(t *testing.T) {
	e := newEnv(t)
	for _, target := range []string{"/api/workspaces", "/api/sessions", "/api/export"} {
		rec := e.call("GET", target, "")
		wantStatus(t, rec, 200)
		if strings.Contains(rec.Body.String(), "null") {
			t.Fatalf("%s tem null: %s", target, rec.Body.String())
		}
	}
}

func TestCreateAliasFromURI(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/aliases", `{"name":"ryzen","uri":"ssh://usuario@100.64.0.2"}`)
	wantStatus(t, rec, 201)
	var a store.Alias
	decode(t, rec, &a)
	if a.Name != "ryzen" || a.User != "usuario" || a.Host != "100.64.0.2" || a.Port != 22 {
		t.Fatalf("alias = %+v", a)
	}
}

func TestCreateAliasInvalid(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/aliases", `{"name":"Ryzen!","uri":"ssh://usuario@100.64.0.2"}`)
	wantError(t, rec, 400, "invalid")
}

func TestCreateAliasConflict(t *testing.T) {
	e := newEnv(t)
	body := `{"name":"ryzen","uri":"ssh://usuario@100.64.0.2"}`
	wantStatus(t, e.call("POST", "/api/aliases", body), 201)
	wantError(t, e.call("POST", "/api/aliases", body), 409, "conflict")
}

func TestDeleteAliasInUseIs409(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}}
		s.Workspaces = []store.Workspace{{ID: "w1", Label: "app", Alias: "ryzen", Dir: "/home/u/app"}}
	})
	wantError(t, e.call("DELETE", "/api/aliases/ryzen", ""), 409, "conflict")
	wantError(t, e.call("DELETE", "/api/aliases/nope", ""), 404, "not_found")
}

func TestAliasTestEndpoint(t *testing.T) {
	e := newEnv(t)
	e.testRes = sshx.TestResult{Result: "ok", Detail: "u", Fingerprint: "SHA256:x", Key: "ssh-ed25519 AAAA"}
	rec := e.call("POST", "/api/aliases/test", `{"uri":"ssh://u@h.example:2200/caminho"}`)
	wantStatus(t, rec, 200)
	var got map[string]any
	decode(t, rec, &got)
	want := map[string]any{"result": "ok", "detail": "u", "fingerprint": "SHA256:x", "key": "ssh-ed25519 AAAA", "user": "u", "host": "h.example", "port": float64(2200)}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s = %v, quer %v (corpo %v)", k, got[k], v, got)
		}
	}
	if e.testTgt != (sshx.Target{User: "u", Host: "h.example", Port: 2200}) {
		t.Fatalf("alvo = %+v", e.testTgt)
	}
}

func TestHostKeyRoutes(t *testing.T) {
	e := newEnv(t)
	// Chave inválida não entra.
	wantError(t, e.call("POST", "/api/hostkeys", `{"hostPort":"h:22","key":"lixo"}`), 400, "invalid")
	// IPv6 com colchetes, como o cliente escapa.
	key := authorizedKey(t)
	wantStatus(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":"[::1]:22","key":%q}`, key)), 204)
	wantStatus(t, e.call("DELETE", "/api/hostkeys/%5B%3A%3A1%5D%3A22", ""), 204)
	wantError(t, e.call("DELETE", "/api/hostkeys/%5B%3A%3A1%5D%3A22", ""), 404, "not_found")
}

func TestTrustHostKeyFirstUse(t *testing.T) {
	e := newEnv(t)
	key := authorizedKey(t)
	wantStatus(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":"h.example:22","key":%q}`, key)), 204)
	found := false
	for _, hk := range e.st.Get().HostKeys {
		if hk.HostPort == "h.example:22" && hk.Key == key {
			found = true
		}
	}
	if !found {
		t.Fatal("chave nova não foi salva")
	}
}

func TestTrustSameKeyIsNoop(t *testing.T) {
	e := newEnv(t)
	key := authorizedKey(t)
	body := fmt.Sprintf(`{"hostPort":"h.example:22","key":%q}`, key)
	wantStatus(t, e.call("POST", "/api/hostkeys", body), 204)
	wantStatus(t, e.call("POST", "/api/hostkeys", body), 204)
	n := 0
	for _, hk := range e.st.Get().HostKeys {
		if hk.HostPort == "h.example:22" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("chaves salvas para h.example:22 = %d, quer 1", n)
	}
}

func TestTrustDifferentKeyIs409(t *testing.T) {
	e := newEnv(t)
	first, second := authorizedKey(t), authorizedKey(t)
	wantStatus(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":"h.example:22","key":%q}`, first)), 204)
	msg := wantError(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":"h.example:22","key":%q}`, second)), 409, "conflict")
	if msg != "esta máquina já tem outra chave salva: apague a chave da máquina antes" {
		t.Fatalf("message = %q", msg)
	}
	for _, hk := range e.st.Get().HostKeys {
		if hk.HostPort == "h.example:22" && hk.Key != first {
			t.Fatal("chave pinada foi trocada")
		}
	}
}

func TestDeleteZonedIPv6HostKey(t *testing.T) {
	e := newEnv(t)
	key := authorizedKey(t)
	wantStatus(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":"[fe80::1%%eth0]:22","key":%q}`, key)), 204)
	wantStatus(t, e.call("DELETE", "/api/hostkeys/%5Bfe80%3A%3A1%25eth0%5D%3A22", ""), 204)
}

func TestListHostKeys(t *testing.T) {
	e := newEnv(t)
	rec := e.call("GET", "/api/hostkeys", "")
	wantStatus(t, rec, 200)
	var body struct {
		HostKeys []struct {
			HostPort    string `json:"hostPort"`
			Key         string `json:"key"`
			Fingerprint string `json:"fingerprint"`
		} `json:"hostKeys"`
	}
	decode(t, rec, &body)
	if len(body.HostKeys) != 1 {
		t.Fatalf("corpo = %s", rec.Body.String())
	}
	hk := body.HostKeys[0]
	if hk.HostPort != "100.64.0.2:22" || !strings.HasPrefix(hk.Fingerprint, "SHA256:") {
		t.Fatalf("hostkey = %+v", hk)
	}
	e.st.Update(func(s *store.State) error { s.HostKeys = nil; return nil })
	if got := strings.TrimSpace(e.call("GET", "/api/hostkeys", "").Body.String()); got != `{"hostKeys":[]}` {
		t.Fatalf("vazio = %s", got)
	}
}

func TestPutWorkspaceAppliesOnlySentFields(t *testing.T) {
	e := newEnv(t)
	seedFolder(e, "w1", "ryzen", "/home/u/app", "app")
	rec := e.call("PUT", "/api/workspaces/w1", `{"label":"novo"}`)
	wantStatus(t, rec, 200)
	if e.dirCalls != 0 {
		t.Fatalf("PUT só de label checou pasta %d vezes", e.dirCalls)
	}
	if ws := e.folder("w1"); ws.Label != "novo" || ws.Dir != "/home/u/app" {
		t.Fatalf("após label: %+v", ws)
	}
	rec = e.call("PUT", "/api/workspaces/w1", `{"dir":"/home/u/outro"}`)
	wantStatus(t, rec, 200)
	if ws := e.folder("w1"); ws.Label != "novo" || ws.Dir != "/home/u/outro" {
		t.Fatalf("após dir: %+v", ws)
	}
}

// Criar a mesma pasta de novo devolve a que existe: 201 na primeira vez, 200 depois, sem duplicar.
func TestCreateWorkspaceTwiceIs200SameFolder(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}} })
	var first, second store.Workspace
	rec := e.call("POST", "/api/workspaces", `{"alias":"ryzen","dir":"/home/u/app"}`)
	wantStatus(t, rec, 201)
	decode(t, rec, &first)
	rec = e.call("POST", "/api/workspaces", `{"alias":"ryzen","dir":"/home/u/app/","label":"outro"}`)
	wantStatus(t, rec, 200)
	decode(t, rec, &second)
	if second.ID != first.ID || len(e.sess.folders) != 1 {
		t.Fatalf("segunda criação = %+v, primeira = %+v, pastas = %d; quer a mesma e uma só", second, first, len(e.sess.folders))
	}
}

// GET /api/workspaces devolve as pastas das máquinas; sem pastas, [].
func TestListWorkspacesFromMachines(t *testing.T) {
	e := newEnv(t)
	var out struct {
		Workspaces []store.Workspace `json:"workspaces"`
	}
	rec := e.call("GET", "/api/workspaces", "")
	wantStatus(t, rec, 200)
	if got := strings.TrimSpace(rec.Body.String()); got != `{"workspaces":[]}` {
		t.Fatalf("vazio = %s", got)
	}
	seedFolder(e, "w1", "ryzen", "/home/u/app", "app")
	seedFolder(e, "w2", "mini", "/srv/m", "m")
	decode(t, e.call("GET", "/api/workspaces", ""), &out)
	if len(out.Workspaces) != 2 || out.Workspaces[0].ID != "w1" || out.Workspaces[1].Alias != "mini" {
		t.Fatalf("pastas = %+v, quer w1 (ryzen) e w2 (mini)", out.Workspaces)
	}
}

func TestDeleteWorkspaceIs204(t *testing.T) {
	e := newEnv(t)
	seedFolder(e, "w1", "ryzen", "/home/u/app", "app")
	wantStatus(t, e.call("DELETE", "/api/workspaces/w1", ""), 204)
	if len(e.sess.folders) != 0 {
		t.Fatalf("pastas = %+v, quer nenhuma", e.sess.folders)
	}
	wantError(t, e.call("DELETE", "/api/workspaces/w1", ""), 404, "not_found")
}

// Mover pela API usa a validação de delta (inteiro, diferente de zero, até 1000) e a ordem da máquina.
func TestMoveWorkspaceRoute(t *testing.T) {
	e := newEnv(t)
	seedFolder(e, "a", "ryzen", "/a", "a")
	seedFolder(e, "b", "ryzen", "/b", "b")
	seedFolder(e, "c", "ryzen", "/c", "c")
	seedFolder(e, "x", "mini", "/x", "x")
	wantStatus(t, e.call("POST", "/api/workspaces/a/move", `{"delta":2}`), 204)
	var ids []string
	for _, w := range []string{"b", "c", "a"} {
		ids = append(ids, e.folder(w).ID)
	}
	if fmt.Sprint(ids) != "[b c a]" || e.folder("x").Order != 0 {
		t.Fatalf("ordem = %v, x = %+v; quer b c a e x intacta", ids, e.folder("x"))
	}
	msg := wantError(t, e.call("POST", "/api/workspaces/a/move", `{"delta":0}`), 400, "invalid")
	if msg != "delta deve ser um inteiro diferente de zero" {
		t.Fatalf("mensagem = %q", msg)
	}
	wantError(t, e.call("POST", "/api/workspaces/a/move", `{"delta":1001}`), 400, "invalid")
	wantError(t, e.call("POST", "/api/workspaces/a/move", `{"delta":1}`), 400, "invalid") // a já é a última
}

func TestPutLaunchersRejectsEmpty(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.call("PUT", "/api/launchers", `{}`), 400, "invalid")
	wantError(t, e.call("PUT", "/api/launchers", `{"launchers":[]}`), 400, "invalid")
	rec := e.call("PUT", "/api/launchers", `{"launchers":[{"name":" shell ","cmd":"","resume":""}]}`)
	wantStatus(t, rec, 200)
	var l []store.Launcher
	for _, x := range e.st.Get().Launchers {
		l = append(l, x)
	}
	if len(l) != 1 || l[0].Name != "shell" {
		t.Fatalf("launchers = %+v", l)
	}
}

func TestCreateWorkspaceChecksDir(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}} })
	e.dirErr = errors.New("no such directory")
	rec := e.call("POST", "/api/workspaces", `{"alias":"ryzen","dir":"/x"}`)
	msg := wantError(t, rec, 400, "invalid")
	if msg != "pasta não existe em ryzen: /x" {
		t.Fatalf("message = %q", msg)
	}
	if e.dirCalls != 1 {
		t.Fatalf("DirCheck chamado %d vezes", e.dirCalls)
	}
}

func TestCreateWorkspaceDefaultLabel(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}} })
	rec := e.call("POST", "/api/workspaces", `{"alias":"ryzen","dir":"/home/usuario/app/"}`)
	wantStatus(t, rec, 201)
	var w store.Workspace
	decode(t, rec, &w)
	if w.Label != "app" || w.Dir != "/home/usuario/app" || w.ID == "" {
		t.Fatalf("workspace = %+v", w)
	}
}

// GET /api/sessions traz as máquinas (mesmo sem pastas) e as pastas; listas vazias saem [].
func TestSessionsListHasMachinesKey(t *testing.T) {
	e := newEnv(t)
	rec := e.call("GET", "/api/sessions", "")
	wantStatus(t, rec, 200)
	if js := rec.Body.String(); !strings.Contains(js, `"machines":[]`) || !strings.Contains(js, `"workspaces":[]`) {
		t.Fatalf("corpo sem listas vazias: %s", js)
	}
	e.sess.machines = []sessions.Machine{{Alias: "ryzen"}, {Alias: "mini", Error: "sem conexão: timeout"}}
	rec = e.call("GET", "/api/sessions", "")
	wantStatus(t, rec, 200)
	var body struct {
		Machines []struct {
			Alias string `json:"alias"`
			Error string `json:"error"`
		} `json:"machines"`
	}
	decode(t, rec, &body)
	if len(body.Machines) != 2 || body.Machines[1].Alias != "mini" || body.Machines[1].Error != "sem conexão: timeout" {
		t.Fatalf("machines = %+v; corpo = %s", body.Machines, rec.Body.String())
	}
}

func TestSessionsListShape(t *testing.T) {
	e := newEnv(t)
	e.sess.views = []sessions.WorkspaceView{{
		Workspace: store.Workspace{ID: "w1", Label: "app", Alias: "ryzen", Dir: "/home/u/app"},
		Sessions:  []sessions.Session{{ID: "00000001", WorkspaceID: "w1", Label: "claude", State: status.Working}},
	}}
	rec := e.call("GET", "/api/sessions", "")
	wantStatus(t, rec, 200)
	var body struct {
		Workspaces []struct {
			Sessions []struct {
				State string `json:"state"`
			} `json:"sessions"`
			Archived []any `json:"archived"`
		} `json:"workspaces"`
	}
	decode(t, rec, &body)
	if len(body.Workspaces) != 1 || len(body.Workspaces[0].Sessions) != 1 {
		t.Fatalf("corpo = %s", rec.Body.String())
	}
	if got := body.Workspaces[0].Sessions[0].State; got != "working" {
		t.Fatalf("state = %q", got)
	}
	if body.Workspaces[0].Archived == nil {
		t.Fatalf("archived é null: %s", rec.Body.String())
	}
}

func TestCreateSessionUnknownLauncher(t *testing.T) {
	e := newEnv(t)
	e.sess.createErr = fmt.Errorf("%q: %w", "nope", sessions.ErrUnknownLauncher)
	rec := e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"nope","cols":80,"rows":24}`)
	wantError(t, rec, 400, "invalid")
}

func TestSessionRemoteFailureIs502(t *testing.T) {
	e := newEnv(t)
	e.sess.createErr = errors.New("ssh: conexão recusada")
	rec := e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"shell","cols":80,"rows":24}`)
	wantError(t, rec, 502, "internal")
}

func TestSessionHarnessAction(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/harness", `{"launcher":"claude"}`)
	wantStatus(t, rec, 204)
	if e.sess.harness != [3]string{"w1", "00000001", "claude"} {
		t.Fatalf("SetHarness recebeu %v", e.sess.harness)
	}
	if !e.sess.harnessDeadline {
		t.Fatal("SetHarness sem prazo no ctx")
	}
}

func TestSessionHarnessEmptyLauncherIs400(t *testing.T) {
	e := newEnv(t)
	for _, body := range []string{`{"launcher":"  "}`, `{}`} {
		rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/harness", body)
		wantError(t, rec, 400, "invalid")
	}
	if e.sess.harness != [3]string{} {
		t.Fatalf("SetHarness foi chamado com launcher vazio: %v", e.sess.harness)
	}
}

func TestSessionHarnessUnknownLauncherIs400(t *testing.T) {
	e := newEnv(t)
	e.sess.harnessErr = fmt.Errorf("%q: %w", "x", sessions.ErrUnknownLauncher)
	rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/harness", `{"launcher":"x"}`)
	wantError(t, rec, 400, "invalid")
}

func TestCreateSessionEmptyLauncherPassesThrough(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"","cols":80,"rows":24}`)
	wantStatus(t, rec, 201)
	if e.sess.createLauncher != "" {
		t.Fatalf("Create recebeu launcher %q, quer vazio", e.sess.createLauncher)
	}
}

func TestMoveInvalidMoveIs400(t *testing.T) {
	// Mover para fora da lista é erro do cliente, não falha do servidor.
	e := newEnv(t)
	e.sess.moveErr = fmt.Errorf("movimento fora da lista: %w", sessions.ErrInvalidMove)
	rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/move", `{"delta":-1}`)
	wantError(t, rec, 400, "invalid")
}

func TestExportHasNoSecrets(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}} })
	rec := e.call("GET", "/api/export", "")
	wantStatus(t, rec, 200)
	if strings.Contains(rec.Body.String(), "tokens") || strings.Contains(rec.Body.String(), "hostKeys") {
		t.Fatalf("export vazou segredo: %s", rec.Body.String())
	}
}

func TestUIFallsBackToIndex(t *testing.T) {
	e := newEnv(t)
	rec := e.do("GET", "/alguma/rota", "", "")
	wantStatus(t, rec, 200)
	if !strings.Contains(rec.Body.String(), "<title>Pier</title>") {
		t.Fatalf("fallback não serviu index.html: %s", rec.Body.String())
	}
	rec = e.do("GET", "/app.js", "", "")
	if rec.Body.String() != "console.log(1)" {
		t.Fatalf("arquivo estático: %s", rec.Body.String())
	}
}

func TestUIPlaceholderWithoutIndex(t *testing.T) {
	e := newEnv(t)
	h := New(Deps{Store: e.st, Sessions: e.sess, UI: fs.FS(fstest.MapFS{".gitkeep": {}})})
	req := httptest.NewRequest("GET", "/", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	wantStatus(t, rec, 200)
	if !strings.Contains(rec.Body.String(), "Tilde: tela ainda não construída") {
		t.Fatalf("placeholder = %q", rec.Body.String())
	}
}

func TestExportImportRoundTrip(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}} })
	exp := e.call("GET", "/api/export", "")
	wantStatus(t, exp, 200)
	wantStatus(t, e.call("POST", "/api/import", exp.Body.String()), 204)
	wantError(t, e.call("POST", "/api/import", `{"aliases":[{"name":"X!","user":"u","host":"h","port":22}]}`), 400, "invalid")
}

func TestAliasTestReturnsHostPort(t *testing.T) {
	e := newEnv(t)
	e.testRes = sshx.TestResult{Result: "ok"}
	rec := e.call("POST", "/api/aliases/test", `{"uri":"ssh://u@h.example:2200/caminho"}`)
	wantStatus(t, rec, 200)
	var got map[string]any
	decode(t, rec, &got)
	if got["hostPort"] != "h.example:2200" {
		t.Fatalf("hostPort = %v, quer h.example:2200 (corpo %v)", got["hostPort"], got)
	}
}

func TestPutHostKeyNormalizesHostPort(t *testing.T) {
	e := newEnv(t)
	key := authorizedKey(t)
	wantStatus(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":"h:022","key":%q}`, key)), 204)
	found := false
	for _, hk := range e.st.Get().HostKeys {
		if hk.HostPort == "h:022" {
			t.Fatal("hostPort foi salvo sem normalizar")
		}
		if hk.HostPort == "h:22" && hk.Key == key {
			found = true
		}
	}
	if !found {
		t.Fatal("chave não foi salva como h:22")
	}
	for _, hp := range []string{"h2:0", "h2:65536", "h2:abc"} {
		wantError(t, e.call("POST", "/api/hostkeys", fmt.Sprintf(`{"hostPort":%q,"key":%q}`, hp, key)), 400, "invalid")
	}
}

const launchToken = "lancamento-de-teste-0123456789abcdefghijklmnop"

func TestLaunchTokenAccepted(t *testing.T) {
	e := newEnvWith(t, func(d *Deps) { d.LaunchToken = launchToken })
	wantStatus(t, e.do("GET", "/api/aliases", "", launchToken), 200)
	// Subprotocolo WebSocket é recusado fora do upgrade de /attach (S-04).
	wantError(t, e.raw("GET", "/api/aliases", map[string]string{
		"Sec-WebSocket-Protocol": "pier, " + launchToken,
	}), 401, "unauthorized")
	// No upgrade de /attach, o token de execução no subprotocolo passa pela auth.
	rec := e.raw("GET", "/api/workspaces/w1/sessions/00000001/attach?cols=80&rows=24", map[string]string{
		"Upgrade":                "websocket",
		"Sec-WebSocket-Protocol": "pier, " + launchToken,
	})
	if rec.Code == http.StatusUnauthorized || rec.Code == http.StatusTooManyRequests {
		t.Fatalf("attach WS com launchToken no subprotocolo foi barrado pela auth: %d %s", rec.Code, rec.Body.String())
	}
	// O token do store continua valendo ao lado do de execução.
	wantStatus(t, e.call("GET", "/api/aliases", ""), 200)
}

func TestLaunchTokenWrongCountsTowardLimit(t *testing.T) {
	e := newEnvWith(t, func(d *Deps) { d.LaunchToken = launchToken })
	for i := 0; i < 5; i++ {
		wantError(t, e.do("GET", "/api/aliases", "", "errado"), 401, "unauthorized")
	}
	wantError(t, e.do("GET", "/api/aliases", "", "errado"), 429, "rate_limited")
}

func TestLaunchTokenEmptyNeverMatches(t *testing.T) {
	bearerEmpty := map[string]string{"Authorization": "Bearer "}
	// Com token de execução definido, "Bearer " vazio não passa.
	e := newEnvWith(t, func(d *Deps) { d.LaunchToken = launchToken })
	wantError(t, e.raw("GET", "/api/aliases", bearerEmpty), 401, "unauthorized")
	// Sem token de execução, também não.
	e = newEnv(t)
	wantError(t, e.raw("GET", "/api/aliases", bearerEmpty), 401, "unauthorized")
}

func TestPubkeyRoute(t *testing.T) {
	const pk = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAItest pier"
	e := newEnvWith(t, func(d *Deps) { d.PublicKey = pk })
	rec := e.call("GET", "/api/pubkey", "")
	wantStatus(t, rec, 200)
	var body struct {
		PublicKey string `json:"publicKey"`
	}
	decode(t, rec, &body)
	if body.PublicKey != pk {
		t.Fatalf("publicKey = %q, quer %q", body.PublicKey, pk)
	}
	wantError(t, e.do("GET", "/api/pubkey", "", ""), 401, "unauthorized")
}

func TestPubkeyWithoutKeyIs404(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.call("GET", "/api/pubkey", ""), 404, "not_found")
}

func TestPubkeyNeverReturnsPrivate(t *testing.T) {
	keyPath := filepath.Join(t.TempDir(), "id_ed25519")
	if err := sshx.GenerateKey(keyPath, "pier"); err != nil {
		t.Fatal(err)
	}
	signer, err := sshx.LoadSigner(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	priv, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	line := sshx.PublicKeyLine(signer, "pier")
	e := newEnvWith(t, func(d *Deps) { d.PublicKey = line })
	body := e.call("GET", "/api/pubkey", "").Body.String()
	if strings.Contains(body, "PRIVATE KEY") {
		t.Fatalf("resposta contém cabeçalho de chave privada: %s", body)
	}
	// Nenhuma linha de corpo da privada (base64) pode aparecer na resposta.
	for _, l := range strings.Split(string(priv), "\n") {
		l = strings.TrimSpace(l)
		if len(l) >= 20 && strings.Contains(body, l) {
			t.Fatalf("resposta contém material da chave privada: %q", l)
		}
	}
}

// Um IP bloqueado pelo limitador (outro app do aparelho errando o token) não tranca o token
// de execução: REST e WebSocket (subprotocolo) continuam entrando. O token do store, no
// mesmo IP, segue com 429.
func TestLaunchTokenPassesWhileIPIsBlocked(t *testing.T) {
	e := newEnvWith(t, func(d *Deps) { d.LaunchToken = launchToken })
	for i := 0; i < 5; i++ {
		wantError(t, e.do("GET", "/api/aliases", "", "errado"), 401, "unauthorized")
	}
	wantError(t, e.do("GET", "/api/aliases", "", "errado"), 429, "rate_limited")
	wantStatus(t, e.do("GET", "/api/aliases", "", launchToken), 200)
	rec := e.raw("GET", "/api/workspaces/w1/sessions/00000001/attach?cols=80&rows=24", map[string]string{
		"Upgrade":                "websocket",
		"Sec-WebSocket-Protocol": "pier, " + launchToken,
	})
	if rec.Code == http.StatusUnauthorized || rec.Code == http.StatusTooManyRequests {
		t.Fatalf("attach WS com launchToken bloqueado foi barrado: %d %s", rec.Code, rec.Body.String())
	}
	wantError(t, e.call("GET", "/api/aliases", ""), 429, "rate_limited")
}

// Token de execução errado com IP bloqueado continua 429: só o token certo fura o limite.
func TestLaunchTokenWrongWhileBlockedIs429(t *testing.T) {
	e := newEnvWith(t, func(d *Deps) { d.LaunchToken = launchToken })
	for i := 0; i < 5; i++ {
		wantError(t, e.do("GET", "/api/aliases", "", "errado"), 401, "unauthorized")
	}
	wantError(t, e.do("GET", "/api/aliases", "", launchToken+"x"), 429, "rate_limited")
}

func TestMoveSessionDeltaTwoIs204(t *testing.T) {
	e := newEnv(t)
	wantStatus(t, e.call("POST", "/api/workspaces/w1/sessions/00000001/move", `{"delta":2}`), 204)
}

func TestMoveSessionDeltaZeroIs400(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/move", `{"delta":0}`)
	msg := wantError(t, rec, 400, "invalid")
	if msg != "delta deve ser um inteiro diferente de zero" {
		t.Fatalf("mensagem = %q", msg)
	}
}

func TestMoveAliasRoute(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{
			{Name: "ryzen", User: "u", Host: "h", Port: 22, Order: 0},
			{Name: "mini", User: "u", Host: "m", Port: 22, Order: 1},
		}
	})
	wantStatus(t, e.call("POST", "/api/aliases/ryzen/move", `{"delta":1}`), 204)
	var out struct {
		Aliases []store.Alias `json:"aliases"`
	}
	decode(t, e.call("GET", "/api/aliases", ""), &out)
	if len(out.Aliases) != 2 || out.Aliases[0].Name != "mini" || out.Aliases[1].Name != "ryzen" {
		t.Fatalf("GET /api/aliases = %+v, quer [mini ryzen]", out.Aliases)
	}
}

func TestMoveAliasErrors(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}}
	})
	rec := e.call("POST", "/api/aliases/ryzen/move", `{"delta":0}`)
	if msg := wantError(t, rec, 400, "invalid"); msg != "delta deve ser um inteiro diferente de zero" {
		t.Fatalf("mensagem = %q", msg)
	}
	rec = e.call("POST", "/api/aliases/ryzen/move", `{"delta":1001}`)
	wantError(t, rec, 400, "invalid")
	rec = e.call("POST", "/api/aliases/nope/move", `{"delta":1}`)
	wantError(t, rec, 404, "not_found")
}

func TestSessionTitleAction(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/title", `{"title":"  ok  "}`)
	wantStatus(t, rec, 204)
	if e.sess.title != [3]string{"w1", "00000001", "ok"} {
		t.Fatalf("SetTitle recebeu %v, quer w1, 00000001 e ok (aparado)", e.sess.title)
	}
}

func TestSessionTitleLimitsAre400(t *testing.T) {
	e := newEnv(t)
	long := strings.Repeat("a", 81)
	rec := e.call("POST", "/api/workspaces/w1/sessions/00000001/title", `{"title":"`+long+`"}`)
	if msg := wantError(t, rec, 400, "invalid"); msg != "título com mais de 80 caracteres" {
		t.Fatalf("mensagem = %q", msg)
	}
	rec = e.call("POST", "/api/workspaces/w1/sessions/00000001/title", `{"title":"a\u0007b"}`)
	if msg := wantError(t, rec, 400, "invalid"); msg != "título com caractere inválido" {
		t.Fatalf("mensagem = %q", msg)
	}
	if e.sess.title != [3]string{} {
		t.Fatalf("SetTitle foi chamado com título inválido: %v", e.sess.title)
	}
}

func TestReconnectAliasRoute(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}}
	})
	rec := e.call("POST", "/api/aliases/ryzen/reconnect", "")
	wantStatus(t, rec, 200)
	var out struct {
		Result string `json:"result"`
		Detail string `json:"detail"`
	}
	decode(t, rec, &out)
	if out.Result != "ok" || out.Detail != "" {
		t.Fatalf("reconnect = %+v, quer {Result:ok Detail:}", out)
	}
	if !slices.Equal(e.forgot, []string{"ryzen"}) {
		t.Fatalf("forgot = %v, quer [ryzen]", e.forgot)
	}
	if e.sess.invalidated < 1 {
		t.Fatalf("invalidated = %d, quer >= 1", e.sess.invalidated)
	}
	if e.dirCalls != 1 || !e.dirDeadline {
		t.Fatalf("dirCalls = %d, dirDeadline = %v, quer 1 e true", e.dirCalls, e.dirDeadline)
	}
}

func TestReconnectAliasOfflineAndNotFound(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{{Name: "mini", User: "u", Host: "m", Port: 22}}
	})
	e.dirErr = context.DeadlineExceeded
	rec := e.call("POST", "/api/aliases/mini/reconnect", "")
	wantStatus(t, rec, 200)
	var out struct {
		Result string `json:"result"`
		Detail string `json:"detail"`
	}
	decode(t, rec, &out)
	if out.Result != "timeout" {
		t.Fatalf("result = %q, quer timeout", out.Result)
	}
	if !slices.Equal(e.forgot, []string{"mini"}) {
		t.Fatalf("forgot = %v, quer [mini]", e.forgot)
	}
	wantError(t, e.call("POST", "/api/aliases/nope/reconnect", ""), 404, "not_found")
}

func TestSecurityHeaders(t *testing.T) {
	e := newEnvWith(t, func(d *Deps) {
		d.UI = fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}}
	})
	want := map[string]string{
		"X-Content-Type-Options": "nosniff",
		"X-Frame-Options":        "DENY",
		"Referrer-Policy":        "no-referrer",
		"Content-Security-Policy": "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
	}
	for _, path := range []string{"/", "/api/health", "/api/aliases"} {
		rec := e.call("GET", path, "")
		wantStatus(t, rec, 200)
		for k, v := range want {
			if got := rec.Header().Get(k); got != v {
				t.Errorf("%s header %s = %q, quer %q", path, k, got, v)
			}
		}
	}
}

func TestCreateSessionDimLimit(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"claude","cols":1001,"rows":24}`), 400, "invalid")
	wantError(t, e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"claude","cols":80,"rows":1001}`), 400, "invalid")
	wantError(t, e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"claude","cols":0,"rows":24}`), 400, "invalid")
}
