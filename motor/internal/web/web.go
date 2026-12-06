// Package web guarda os arquivos da tela, embutidos no binário.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// FS devolve a raiz da tela (o conteúdo de dist/).
func FS() fs.FS {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err) // dist/ existe por construção: o .gitkeep garante
	}
	return sub
}
