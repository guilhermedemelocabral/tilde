package api

import (
	"errors"
	"fmt"
	"net/http"

	"pier/internal/dirs"
	"pier/internal/store"
)

// listDirs lista as subpastas de um caminho num alias. Sem path, ou com path vazio, a
// listagem é a da casa (~).
func (s *server) listDirs(w http.ResponseWriter, r *http.Request) {
	alias := r.PathValue("name")
	if _, ok := store.FindAlias(s.d.Store.Get(), alias); !ok {
		fail(w, notFound("máquina desconhecida: "+alias))
		return
	}
	p := r.URL.Query().Get("path")
	if p == "" {
		p = "~"
	}
	ctx, cancel := withDeadline(r)
	defer cancel()
	l, err := s.d.ListDirs(ctx, alias, p)
	if err != nil {
		fail(w, dirsErr(alias, p, err))
		return
	}
	l.Dirs = nonNil(l.Dirs)
	writeJSON(w, http.StatusOK, l)
}

// dirsErr traduz os erros de dirs.List para a resposta da API.
func dirsErr(alias, p string, err error) error {
	switch {
	case errors.Is(err, dirs.ErrBadPath):
		return badRequest(dirs.ErrBadPath.Error())
	case errors.Is(err, dirs.ErrNotFound):
		return notFound(fmt.Sprintf("pasta não encontrada em %s: %s", alias, p))
	case errors.Is(err, dirs.ErrNotDir):
		return badRequest(fmt.Sprintf("não é uma pasta: %s", p))
	case errors.Is(err, dirs.ErrDenied):
		return &apiErr{http.StatusForbidden, "forbidden", fmt.Sprintf("sem permissão para abrir %s em %s", p, alias)}
	}
	return &apiErr{http.StatusBadGateway, "internal", fmt.Sprintf("falha ao listar pastas em %s: %v", alias, err)}
}
