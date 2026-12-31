package api

import (
	"fmt"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"pier/internal/title"
)

func (s *server) listSessions(w http.ResponseWriter, r *http.Request) {
	l, err := s.d.Sessions.List(r.Context())
	if err != nil {
		sessionFail(w, err)
		return
	}
	for i := range l.Workspaces {
		l.Workspaces[i].Sessions = nonNil(l.Workspaces[i].Sessions)
		l.Workspaces[i].Archived = nonNil(l.Workspaces[i].Archived)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"machines":   nonNil(l.Machines),
		"workspaces": nonNil(l.Workspaces),
	})
}

func (s *server) createSession(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Launcher string `json:"launcher"`
		Cols     int    `json:"cols"`
		Rows     int    `json:"rows"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	if b.Cols < minTermDim || b.Cols > maxTermDim || b.Rows < minTermDim || b.Rows > maxTermDim {
		fail(w, badRequest("cols e rows precisam ser inteiros de 1 a 1000"))
		return
	}
	ctx, cancel := withDeadline(r)
	defer cancel()
	sess, err := s.d.Sessions.Create(ctx, r.PathValue("id"), b.Launcher, b.Cols, b.Rows)
	if err != nil {
		sessionFail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, sess)
}

// checkTitle confere o título dado à mão (já aparado): até title.Max runas e nenhum caractere de
// controle. Fora disso é erro do cliente (400).
func checkTitle(t string) error {
	if utf8.RuneCountInString(t) > title.Max {
		return badRequest(fmt.Sprintf("título com mais de %d caracteres", title.Max))
	}
	for _, r := range t {
		if unicode.IsControl(r) {
			return badRequest("título com caractere inválido")
		}
	}
	return nil
}

// sessionAction roda archive, reopen, end, move, harness ou title numa sessão. Move leva
// {"delta"}; harness leva {"launcher"}; title leva {"title"} ("" volta ao automático).
func (s *server) sessionAction(w http.ResponseWriter, r *http.Request) {
	wsID, sid := r.PathValue("id"), r.PathValue("sid")
	ctx, cancel := withDeadline(r)
	defer cancel()
	var err error
	switch action := r.PathValue("action"); action {
	case "archive":
		err = s.d.Sessions.Archive(ctx, wsID, sid)
	case "reopen":
		err = s.d.Sessions.Reopen(ctx, wsID, sid)
	case "end":
		err = s.d.Sessions.End(ctx, wsID, sid)
	case "move":
		var b struct {
			Delta int `json:"delta"`
		}
		if !decodeBody(w, r, &b) {
			return
		}
		if err := checkDelta(b.Delta); err != nil {
			fail(w, err)
			return
		}
		err = s.d.Sessions.Move(ctx, wsID, sid, b.Delta)
	case "harness":
		var b struct {
			Launcher string `json:"launcher"`
		}
		if !decodeBody(w, r, &b) {
			return
		}
		if b.Launcher = strings.TrimSpace(b.Launcher); b.Launcher == "" {
			fail(w, badRequest("launcher vazio"))
			return
		}
		err = s.d.Sessions.SetHarness(ctx, wsID, sid, b.Launcher)
	case "title":
		var b struct {
			Title string `json:"title"`
		}
		if !decodeBody(w, r, &b) {
			return
		}
		t := strings.TrimSpace(b.Title)
		if err := checkTitle(t); err != nil {
			fail(w, err)
			return
		}
		err = s.d.Sessions.SetTitle(ctx, wsID, sid, t)
	default:
		fail(w, badRequest("ação desconhecida: "+action))
		return
	}
	if err != nil {
		sessionFail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
