// Package api é a API REST que a tela do Pier consome. Toda rota /api/ exceto
// /api/health exige Authorization: Bearer <token>. Os demais caminhos servem a tela.
package api

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"strings"
	"time"

	"pier/internal/auth"
	"pier/internal/dirs"
	"pier/internal/hosts"
	"pier/internal/sessions"
	"pier/internal/sshcfg"
	"pier/internal/sshx"
	"pier/internal/store"
)

// SessionsAPI é o serviço de sessões visto pela API. É o sessions.Service.
type SessionsAPI interface {
	List(ctx context.Context) (sessions.Listing, error)
	// Pastas: ficam no registro de cada máquina (ver sessions/folders.go).
	Folders(ctx context.Context) ([]store.Workspace, error)
	Folder(ctx context.Context, wsID string) (store.Workspace, error)
	CreateFolder(ctx context.Context, alias, dir, label string) (store.Workspace, bool, error)
	UpdateFolder(ctx context.Context, wsID string, label, dir *string) (store.Workspace, error)
	DeleteFolder(ctx context.Context, wsID string) error
	MoveFolder(ctx context.Context, wsID string, delta int) error
	Create(ctx context.Context, wsID, launcher string, cols, rows int) (sessions.Session, error)
	Archive(ctx context.Context, wsID, id string) error
	Reopen(ctx context.Context, wsID, id string) error
	End(ctx context.Context, wsID, id string) error
	Move(ctx context.Context, wsID, id string, delta int) error
	// SetHarness grava o lançador escolhido na sessão (rótulo, comando e retomada).
	SetHarness(ctx context.Context, wsID, id, launcher string) error
	// SetTitle dá à sessão um título à mão; "" volta ao automático.
	SetTitle(ctx context.Context, wsID, id, title string) error
	Attach(ctx context.Context, wsID, id string, ignoreSize bool) (alias, cmd string, err error)
	// AttachExternal devolve o alias e o comando para anexar a uma sessão tmux externa.
	AttachExternal(ctx context.Context, alias, name string) (string, string, error)
	// Invalidate descarta a listagem em cache: as rotas de máquinas mudam o que ela mostra.
	Invalidate()
}

// Deps são as dependências do servidor. Limiter nil vira um limitador novo. Forget, se
// dado, solta a conexão de controle de um alias (quando o alias some ou muda de máquina).
// LaunchToken, se não vazio, também autentica (só em memória, comparação em tempo
// constante). PublicKey, se não vazio, é a linha authorized_keys servida em /api/pubkey.
type Deps struct {
	Store       *store.Store
	Sessions    SessionsAPI
	Test        func(ctx context.Context, t sshx.Target) sshx.TestResult
	DirCheck    func(ctx context.Context, alias, dir string) error                   // `test -d <Shq(dir)>`
	ListDirs      func(ctx context.Context, alias, path string) (dirs.Listing, error)  // dirs.List sobre o pool: subpastas de um caminho remoto
	SaveImage     func(ctx context.Context, alias string, data []byte) (string, error) // images.Save sobre o pool: caminho absoluto na máquina
	ReadSSHConfig func() ([]sshcfg.Entry, error)                                       // lê ~/.ssh/config (sem chaves nem diretivas externas)
	Attach        func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error)
	Forget      func(alias string)
	UI          fs.FS
	Limiter     *auth.Limiter
	LaunchToken string
	PublicKey   string
	MaxAttaches int // limite de conexões /attach simultâneas; <= 0 usa defaultMaxAttaches
}

const defaultMaxAttaches = 64

// maxBody limita o corpo de qualquer requisição.
const maxBody = 4 << 20

// mutateTimeout limita as chamadas que mudam estado nas máquinas (sessões e pastas).
const mutateTimeout = 15 * time.Second

// forget solta a conexão de controle do alias, se quem montou o servidor deu como.
func (s *server) forget(alias string) {
	if s.d.Forget != nil {
		s.d.Forget(alias)
	}
}

// withDeadline dá ao ctx da requisição o prazo de mutateTimeout.
func withDeadline(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), mutateTimeout)
}

type server struct {
	d         Deps
	mux       *http.ServeMux
	attachSem chan struct{}
}

// New monta o handler HTTP.
func New(d Deps) http.Handler {
	if d.Limiter == nil {
		d.Limiter = &auth.Limiter{}
	}
	maxAttaches := d.MaxAttaches
	if maxAttaches <= 0 {
		maxAttaches = defaultMaxAttaches
	}
	s := &server{
		d:         d,
		mux:       http.NewServeMux(),
		attachSem: make(chan struct{}, maxAttaches),
	}
	s.routes()
	return s
}

func (s *server) routes() {
	m := s.mux
	m.HandleFunc("GET /api/health", s.health)
	m.HandleFunc("GET /api/pubkey", s.pubkey)
	m.HandleFunc("GET /api/aliases", s.listAliases)
	m.HandleFunc("GET /api/ssh-config", s.listSSHConfig)
	m.HandleFunc("POST /api/aliases", s.createAlias)
	m.HandleFunc("POST /api/aliases/test", s.testAlias)
	m.HandleFunc("DELETE /api/aliases/{name}", s.deleteAlias)
	m.HandleFunc("POST /api/aliases/{name}/move", s.moveAlias)
	m.HandleFunc("POST /api/aliases/{name}/reconnect", s.reconnectAlias)
	m.HandleFunc("GET /api/aliases/{name}/dirs", s.listDirs)
	m.HandleFunc("GET /api/aliases/{name}/tmux/{session}/attach", s.attachExternal)
	m.HandleFunc("GET /api/hostkeys", s.listHostKeys)
	m.HandleFunc("POST /api/hostkeys", s.putHostKey)
	m.HandleFunc("DELETE /api/hostkeys/{hostport}", s.deleteHostKey)
	m.HandleFunc("GET /api/workspaces", s.listWorkspaces)
	m.HandleFunc("POST /api/workspaces", s.createWorkspace)
	m.HandleFunc("PUT /api/workspaces/{id}", s.updateWorkspace)
	m.HandleFunc("DELETE /api/workspaces/{id}", s.deleteWorkspace)
	m.HandleFunc("POST /api/workspaces/{id}/move", s.moveWorkspace)
	m.HandleFunc("GET /api/launchers", s.getLaunchers)
	m.HandleFunc("PUT /api/launchers", s.putLaunchers)
	m.HandleFunc("GET /api/wall", s.getWall)
	m.HandleFunc("PUT /api/wall", s.putWall)
	m.HandleFunc("POST /api/wall/layouts", s.createWallLayout)
	m.HandleFunc("DELETE /api/wall/layouts/{id}", s.deleteWallLayout)
	m.HandleFunc("GET /api/export", s.export)
	m.HandleFunc("POST /api/import", s.importDoc)
	m.HandleFunc("GET /api/sessions", s.listSessions)
	m.HandleFunc("POST /api/workspaces/{id}/sessions", s.createSession)
	m.HandleFunc("POST /api/workspaces/{id}/sessions/{sid}/{action}", s.sessionAction)
	m.HandleFunc("GET /api/workspaces/{id}/sessions/{sid}/attach", s.attach)
	m.HandleFunc("POST /api/workspaces/{id}/images", s.uploadImage)
	m.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeErr(w, http.StatusNotFound, "not_found", "rota desconhecida")
	})
	m.HandleFunc("/", s.ui)
}

// setSecurityHeaders aplica os cabeçalhos HTTP de defesa em profundidade.
func setSecurityHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
}

// ServeHTTP aplica os cabeçalhos de segurança e a autenticação antes do roteamento. O
// token de execução passa antes do limitador: é o token da própria tela, e um IP bloqueado
// por outro app do aparelho (que erra o token do store) não pode trancar a tela. Os
// tokens do store continuam passando pelo limite: um IP com 5 falhas recebe 429 até a
// janela fechar.
func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	setSecurityHeaders(w)
	if !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api/health" {
		s.mux.ServeHTTP(w, r)
		return
	}
	presented := presentedToken(r)
	if s.launchOK(presented) {
		s.mux.ServeHTTP(w, r)
		return
	}
	ip := clientIP(r)
	if !s.d.Limiter.Allowed(ip) {
		writeErr(w, http.StatusTooManyRequests, "rate_limited", "muitas tentativas com token inválido; espere um minuto")
		return
	}
	if _, ok := auth.Check(s.d.Store.Get().Tokens, presented); !ok {
		s.d.Limiter.Fail(ip)
		writeErr(w, http.StatusUnauthorized, "unauthorized", "token ausente ou inválido")
		return
	}
	s.mux.ServeHTTP(w, r)
}

// presentedToken lê o token do cabeçalho Authorization ou, na falta dele, do subprotocolo
// do WebSocket apenas em upgrade da rota /attach. Vazio se não houver nenhum.
func presentedToken(r *http.Request) string {
	if t, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
		return t
	}
	if strings.EqualFold(r.Header.Get("Upgrade"), "websocket") && strings.HasSuffix(r.URL.Path, "/attach") {
		return protocolToken(r)
	}
	return ""
}

// launchOK diz se o token apresentado é o de execução. Vazio nunca bate; a comparação é
// em tempo constante.
func (s *server) launchOK(presented string) bool {
	return presented != "" && s.d.LaunchToken != "" &&
		subtle.ConstantTimeCompare([]byte(presented), []byte(s.d.LaunchToken)) == 1
}

// pubkey devolve a chave pública do motor, se ele tem uma própria (--gen-key). Sem ela,
// 404: o motor do VPS não anuncia chave que não é dele. A privada nunca sai daqui.
func (s *server) pubkey(w http.ResponseWriter, r *http.Request) {
	if s.d.PublicKey == "" {
		fail(w, notFound("este motor não tem chave própria"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"publicKey": s.d.PublicKey})
}

// protocolToken lê o token do subprotocolo "pier, <token>", que a tela manda ao abrir o
// WebSocket: o navegador não deixa definir Authorization numa conexão WebSocket.
func protocolToken(r *http.Request) string {
	parts := strings.Split(strings.Join(r.Header.Values("Sec-WebSocket-Protocol"), ","), ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	if len(parts) >= 2 && parts[0] == "pier" {
		return parts[1]
	}
	return ""
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// apiErr é um erro com status e código prontos para a resposta.
type apiErr struct {
	status int
	code   string
	msg    string
}

func (e *apiErr) Error() string { return e.msg }

func badRequest(msg string) error { return &apiErr{http.StatusBadRequest, "invalid", msg} }
func conflict(msg string) error   { return &apiErr{http.StatusConflict, "conflict", msg} }
func notFound(msg string) error   { return &apiErr{http.StatusNotFound, "not_found", msg} }

// maxMoveDelta limita o passo de uma mudança de ordem. Vale para sessões, pastas e máquinas.
const maxMoveDelta = 1000

// checkDelta confere o passo de uma rota de mover: inteiro, diferente de zero, |delta| até
// maxMoveDelta. Fora disso é erro do cliente (400).
func checkDelta(delta int) error {
	if delta == 0 || delta > maxMoveDelta || delta < -maxMoveDelta {
		return badRequest("delta deve ser um inteiro diferente de zero")
	}
	return nil
}

// fail responde um erro de apiErr com o status dele; qualquer outro vira 500.
func fail(w http.ResponseWriter, err error) {
	var ae *apiErr
	if errors.As(err, &ae) {
		writeErr(w, ae.status, ae.code, ae.msg)
		return
	}
	writeErr(w, http.StatusInternalServerError, "internal", err.Error())
}

// sessionFail traduz os erros do serviço de sessões.
func sessionFail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, sessions.ErrUnknownLauncher), errors.Is(err, sessions.ErrInvalidMove), errors.Is(err, sessions.ErrInvalidName):
		writeErr(w, http.StatusBadRequest, "invalid", err.Error())
	case errors.Is(err, sessions.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, sessions.ErrConflict):
		writeErr(w, http.StatusConflict, "conflict", err.Error())
	default:
		writeErr(w, http.StatusBadGateway, "internal", err.Error())
	}
}

// decodeBody lê o JSON do corpo. Em caso de erro responde 400 e devolve false.
func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid", "corpo JSON inválido: "+err.Error())
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": msg}})
}

// nonNil troca nil por lista vazia, para que o JSON diga [] e não null.
func nonNil[T any](xs []T) []T {
	if xs == nil {
		return []T{}
	}
	return xs
}
