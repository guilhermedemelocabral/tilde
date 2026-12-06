package sessions

import (
	"bytes"
	"cmp"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"pier/internal/registry"
	"pier/internal/store"
)

// folderCacheVersion é a versão do arquivo folders-cache.json.
const folderCacheVersion = 1

// folderCacheFile é o conteúdo de folders-cache.json: as últimas pastas conhecidas de cada máquina.
// Serve para a lista não perder as pastas de uma máquina que está fora do ar quando o motor reinicia.
// Fica na pasta de dados, fora do state.json (que é o que a exportação lê).
type folderCacheFile struct {
	Version  int                          `json:"version"`
	Machines map[string][]registry.Folder `json:"machines"`
}

// loadFolderCache põe no índice as pastas do arquivo de cache, uma vez por processo. Sem arquivo,
// arquivo inválido ou versão desconhecida: cache vazio, sem erro. Pasta que o índice já conhece
// não é trocada. Chamado antes de qualquer uso do índice (mu não pode estar travado aqui).
func (s *Service) loadFolderCache() {
	s.loadOnce.Do(func() {
		if s.FoldersCache == "" {
			return
		}
		raw, err := os.ReadFile(s.FoldersCache)
		if err != nil {
			return
		}
		var f folderCacheFile
		if err := json.Unmarshal(raw, &f); err != nil || f.Version != folderCacheVersion {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		idx := make(map[string]store.Workspace, len(s.index)+len(f.Machines))
		for id, ws := range s.index {
			idx[id] = ws
		}
		for alias, folders := range f.Machines {
			for _, fo := range folders {
				if fo.ID == "" {
					continue
				}
				if _, ok := idx[fo.ID]; !ok {
					idx[fo.ID] = folderWS(alias, fo)
				}
			}
		}
		s.index = idx
	})
}

// saveFolderCacheLocked grava o arquivo com as pastas que o índice conhece, se o conteúdo mudou desde
// a última gravação. Sob mu. Falha de gravação é ignorada: o cache só guarda o que já se sabia.
func (s *Service) saveFolderCacheLocked() {
	if s.FoldersCache == "" {
		return
	}
	byAlias := map[string][]registry.Folder{}
	for _, ws := range s.index {
		byAlias[ws.Alias] = append(byAlias[ws.Alias], registry.Folder{ID: ws.ID, Label: ws.Label, Dir: ws.Dir, Order: ws.Order})
	}
	for alias := range byAlias {
		slices.SortFunc(byAlias[alias], func(a, b registry.Folder) int {
			return cmp.Or(cmp.Compare(a.Order, b.Order), strings.Compare(a.ID, b.ID))
		})
	}
	data, err := json.MarshalIndent(folderCacheFile{Version: folderCacheVersion, Machines: byAlias}, "", "  ")
	if err != nil {
		return
	}
	data = append(data, '\n')
	if bytes.Equal(data, s.folderCacheLast) {
		return
	}
	if err := writeFileAtomic(s.FoldersCache, data); err != nil {
		return
	}
	s.folderCacheLast = data
}

// writeFileAtomic grava data em path por um arquivo temporário ao lado e um renomear, para que uma
// leitura nunca veja o arquivo pela metade.
func writeFileAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
