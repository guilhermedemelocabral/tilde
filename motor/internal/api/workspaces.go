package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"

	"pier/internal/store"
)

// defaultLabel é o nome da última pasta do caminho; "/" fica como está.
func defaultLabel(dir string) string {
	b := path.Base(strings.TrimRight(dir, "/"))
	if b == "." || b == "/" {
		return dir
	}
	return b
}

// As pastas moram no registro de cada máquina; estas rotas só traduzem HTTP para o serviço de
// sessões. Os caminhos e os corpos são os de antes.
func (s *server) listWorkspaces(w http.ResponseWriter, r *http.Request) {
	folders, err := s.d.Sessions.Folders(r.Context())
	if err != nil {
		sessionFail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"workspaces": nonNil(folders)})
}

// checkDir pede à máquina remota que confirme a pasta. Qualquer falha vira 400.
func (s *server) checkDir(ctx context.Context, alias, dir string) error {
	if err := s.d.DirCheck(ctx, alias, dir); err != nil {
		return badRequest(fmt.Sprintf("pasta não existe em %s: %s", alias, dir))
	}
	return nil
}

// createWorkspace põe a pasta na máquina. Se a máquina já tem essa pasta, devolve a que existe
// (200); se criou, 201.
func (s *server) createWorkspace(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Alias string `json:"alias"`
		Dir   string `json:"dir"`
		Label string `json:"label"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	dir := store.CleanDir(b.Dir)
	ws := store.Workspace{Label: b.Label, Alias: b.Alias, Dir: dir}
	if ws.Label == "" {
		ws.Label = defaultLabel(dir)
	}
	if err := store.ValidateWorkspace(s.d.Store.Get(), ws); err != nil {
		fail(w, badRequest(err.Error()))
		return
	}
	ctx, cancel := withDeadline(r)
	defer cancel()
	if err := s.checkDir(ctx, ws.Alias, ws.Dir); err != nil {
		fail(w, err)
		return
	}
	out, created, err := s.d.Sessions.CreateFolder(ctx, ws.Alias, ws.Dir, ws.Label)
	if err != nil {
		sessionFail(w, err)
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(w, status, out)
}

// updateWorkspace troca só os campos enviados. A pasta nova passa pela checagem remota antes;
// o serviço confere sessões abertas e pasta repetida na própria máquina.
func (s *server) updateWorkspace(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var b struct {
		Label *string `json:"label"`
		Dir   *string `json:"dir"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	var label *string
	if b.Label != nil {
		l := strings.TrimSpace(*b.Label)
		if l == "" {
			fail(w, badRequest("label vazio"))
			return
		}
		label = &l
	}
	ctx, cancel := withDeadline(r)
	defer cancel()
	var dir *string
	if b.Dir != nil {
		d := store.CleanDir(*b.Dir)
		if !path.IsAbs(d) {
			fail(w, badRequest(fmt.Sprintf("dir precisa ser absoluto: %q", d)))
			return
		}
		dir = &d
		cur, err := s.d.Sessions.Folder(ctx, id)
		if err != nil {
			sessionFail(w, err)
			return
		}
		if d != cur.Dir {
			if err := s.checkDir(ctx, cur.Alias, d); err != nil {
				fail(w, err)
				return
			}
		}
	}
	out, err := s.d.Sessions.UpdateFolder(ctx, id, label, dir)
	if err != nil {
		sessionFail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) deleteWorkspace(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := withDeadline(r)
	defer cancel()
	if err := s.d.Sessions.DeleteFolder(ctx, r.PathValue("id")); err != nil {
		sessionFail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) moveWorkspace(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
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
	ctx, cancel := withDeadline(r)
	defer cancel()
	if err := s.d.Sessions.MoveFolder(ctx, id, b.Delta); err != nil {
		sessionFail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) getLaunchers(w http.ResponseWriter, r *http.Request) {
	st := s.d.Store.Get()
	writeJSON(w, http.StatusOK, map[string]any{"launchers": nonNil(st.Launchers)})
}

// putLaunchers troca a lista inteira de lançadores. A lista não pode vir vazia nem
// faltar; nomes saem sem espaços nas pontas e não podem se repetir.
func (s *server) putLaunchers(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Launchers []store.Launcher `json:"launchers"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	if len(b.Launchers) == 0 {
		fail(w, badRequest("lista de lançadores vazia"))
		return
	}
	seen := map[string]bool{}
	list := make([]store.Launcher, 0, len(b.Launchers))
	for _, l := range b.Launchers {
		name := strings.TrimSpace(l.Name)
		if name == "" {
			fail(w, badRequest("lançador sem nome"))
			return
		}
		if seen[name] {
			fail(w, badRequest("lançador repetido: "+name))
			return
		}
		seen[name] = true
		l.Name = name
		list = append(list, l)
	}
	err := s.d.Store.Update(func(st *store.State) error {
		st.Launchers = append([]store.Launcher{}, list...)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"launchers": list})
}

// normalized preenche listas nil, para que o export tenha [] e não null.
func normalized(st store.State) store.State {
	st.Aliases = nonNil(st.Aliases)
	st.Workspaces = nonNil(st.Workspaces)
	st.Launchers = nonNil(st.Launchers)
	return st
}

func (s *server) export(w http.ResponseWriter, r *http.Request) {
	data, err := store.ExportJSON(normalized(s.d.Store.Get()))
	if err != nil {
		fail(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *server) importDoc(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		fail(w, badRequest("corpo inválido: "+err.Error()))
		return
	}
	var bad error
	err = s.d.Store.Update(func(st *store.State) error {
		bad = store.ImportJSON(st, data)
		return bad
	})
	if bad != nil {
		var ce *store.ImportConflictError
		if errors.As(bad, &ce) {
			fail(w, conflict(bad.Error()))
			return
		}
		fail(w, badRequest(bad.Error()))
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	s.invalidateSessions()
	w.WriteHeader(http.StatusNoContent)
}
