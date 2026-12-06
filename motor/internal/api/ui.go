package api

import (
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

// ui serve os arquivos de Deps.UI. Caminho sem arquivo cai em index.html, para que a
// tela cuide das próprias rotas. Sem index.html, responde um texto de espera.
func (s *server) ui(w http.ResponseWriter, r *http.Request) {
	ui := s.d.UI
	if ui == nil {
		placeholder(w)
		return
	}
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if !isFile(ui, name) {
		name = "index.html"
	}
	data, err := fs.ReadFile(ui, name)
	if err != nil {
		placeholder(w)
		return
	}
	ct := mime.TypeByExtension(path.Ext(name))
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	_, _ = w.Write(data)
}

func isFile(fsys fs.FS, name string) bool {
	if name == "" {
		return false
	}
	info, err := fs.Stat(fsys, name)
	return err == nil && !info.IsDir()
}

func placeholder(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = w.Write([]byte("Tilde: tela ainda não construída"))
}
