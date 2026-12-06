package sessions

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"pier/internal/order"
	"pier/internal/registry"
	"pier/internal/store"
)

// ErrConflict indica uma mudança de pasta que a máquina não aceita agora: a pasta antiga tem
// sessão aberta, ou o caminho novo já é de outra pasta da máquina. É erro do cliente (409).
var ErrConflict = errors.New("conflito")

// conflictErr é um ErrConflict com a mensagem que a tela mostra.
type conflictErr struct{ msg string }

func (e *conflictErr) Error() string        { return e.msg }
func (e *conflictErr) Is(target error) bool { return target == ErrConflict }

// Folders devolve as pastas de todas as máquinas, na ordem da listagem (máquina, depois pasta).
func (s *Service) Folders(ctx context.Context) ([]store.Workspace, error) {
	l, err := s.List(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]store.Workspace, 0, len(l.Workspaces))
	for _, v := range l.Workspaces {
		out = append(out, v.Workspace)
	}
	return out, nil
}

// Folder devolve a pasta com esse id (ver lookupFolder).
func (s *Service) Folder(ctx context.Context, wsID string) (store.Workspace, error) {
	return s.lookupFolder(ctx, wsID)
}

// CreateFolder põe uma pasta no registro da máquina. Se a máquina já tem essa Dir, devolve a
// pasta que existe, com created false, sem gravar.
func (s *Service) CreateFolder(ctx context.Context, alias, dir, label string) (store.Workspace, bool, error) {
	created := false
	f, err := s.mutateFolders(ctx, alias, func(f *registry.File) error {
		created = s.mergeFolders(f, []store.Workspace{{ID: s.newID(), Label: label, Alias: alias, Dir: dir}})
		if !created {
			return registry.ErrNoChange
		}
		return nil
	})
	if err != nil {
		return store.Workspace{}, false, err
	}
	i := slices.IndexFunc(f.Folders, func(fo registry.Folder) bool { return fo.Dir == dir })
	if i < 0 {
		return store.Workspace{}, false, fmt.Errorf("pasta %q não ficou no registro de %s", dir, alias)
	}
	return folderWS(alias, f.Folders[i]), created, nil
}

// UpdateFolder troca o rótulo e/ou a pasta (dir) de uma pasta da máquina. Trocar a pasta com
// sessão não arquivada nela, ou para um caminho que já é de outra pasta da máquina, é ErrConflict.
func (s *Service) UpdateFolder(ctx context.Context, wsID string, label, dir *string) (store.Workspace, error) {
	cur, err := s.lookupFolder(ctx, wsID)
	if err != nil {
		return store.Workspace{}, err
	}
	var out store.Workspace
	_, err = s.mutateFolders(ctx, cur.Alias, func(f *registry.File) error {
		i := slices.IndexFunc(f.Folders, func(fo registry.Folder) bool { return fo.ID == wsID })
		if i < 0 {
			return notFound(nounFolder, wsID)
		}
		fo := &f.Folders[i]
		changed := false
		if label != nil && *label != fo.Label {
			fo.Label = *label
			changed = true
		}
		if dir != nil && *dir != fo.Dir {
			if slices.ContainsFunc(f.Sessions, func(e registry.Entry) bool { return e.Dir == fo.Dir && !e.Archived }) {
				return &conflictErr{"há tarefas abertas nesta pasta; encerre ou arquive antes de mudar"}
			}
			if slices.ContainsFunc(f.Folders, func(o registry.Folder) bool { return o.ID != wsID && o.Dir == *dir }) {
				return &conflictErr{"essa pasta já está no menu"}
			}
			fo.Dir = *dir
			changed = true
		}
		out = folderWS(cur.Alias, *fo)
		if !changed {
			return registry.ErrNoChange
		}
		return nil
	})
	if err != nil {
		return store.Workspace{}, err
	}
	return out, nil
}

// DeleteFolder tira a pasta do registro da máquina. As sessões dela continuam no registro.
func (s *Service) DeleteFolder(ctx context.Context, wsID string) error {
	cur, err := s.lookupFolder(ctx, wsID)
	if err != nil {
		return err
	}
	_, err = s.mutateFolders(ctx, cur.Alias, func(f *registry.File) error {
		i := slices.IndexFunc(f.Folders, func(fo registry.Folder) bool { return fo.ID == wsID })
		if i < 0 {
			return notFound(nounFolder, wsID)
		}
		f.Folders = slices.Delete(f.Folders, i, i+1)
		return nil
	})
	return err
}

// MoveFolder leva a pasta para a posição + delta entre as pastas da mesma máquina. As pastas de
// outras máquinas não se movem.
func (s *Service) MoveFolder(ctx context.Context, wsID string, delta int) error {
	cur, err := s.lookupFolder(ctx, wsID)
	if err != nil {
		return err
	}
	_, err = s.mutateFolders(ctx, cur.Alias, func(f *registry.File) error {
		ids := folderOrder(f.Folders)
		pos := slices.IndexFunc(ids, func(i int) bool { return f.Folders[i].ID == wsID })
		if pos < 0 {
			return notFound(nounFolder, wsID)
		}
		moved, err := order.Move(ids, pos, delta)
		if err != nil {
			return fmt.Errorf("%v: %w", err, ErrInvalidMove)
		}
		for k, i := range moved {
			f.Folders[i].Order = k
		}
		return nil
	})
	return err
}

// mutateFolders muda o registro de uma máquina sob wmu. Antes tira as pastas legadas dela do
// store (ensureMigrated). Depois lê o registro, aplica fn e grava com CAS. Se deu certo, o índice
// da máquina passa a ser o arquivo gravado; se não, só as listagens em curso deixam de gravar o
// índice dela. Devolve o registro como ficou (ou como estava, se fn não mudou nada).
func (s *Service) mutateFolders(ctx context.Context, alias string, fn func(*registry.File) error) (registry.File, error) {
	s.loadFolderCache() // antes de qualquer mudança no índice: o arquivo não pode ser sobrescrito pela metade
	s.wmu.Lock()
	defer s.wmu.Unlock()
	if err := s.ensureMigrated(ctx, alias); err != nil {
		s.markFolders(alias, nil)
		return registry.File{}, err
	}
	var out registry.File
	err := registry.Modify(ctx, s.Runner, alias, func(f *registry.File) error {
		err := fn(f)
		out = *f
		return err
	})
	if err != nil {
		s.markFolders(alias, nil)
		return registry.File{}, err
	}
	s.markFolders(alias, &out)
	return out, nil
}

// ensureMigrated põe as pastas legadas da máquina (em st.Workspaces) no registro dela, para que
// a mudança enxergue todas. Sem legadas, não faz nada.
func (s *Service) ensureMigrated(ctx context.Context, alias string) error {
	legacy := legacyOf(s.Store.Get(), alias)
	if len(legacy) == 0 {
		return nil
	}
	out, err := s.migrateOne(ctx, alias, legacy)
	if err != nil {
		return err
	}
	s.markFolders(alias, &out)
	return nil
}

// markFolders anota, sob mu, que a máquina mudou. Com f, o índice dela passa a ser o arquivo dado;
// sem f, o índice fica como está e as listagens que começaram antes não o gravam mais.
func (s *Service) markFolders(alias string, f *registry.File) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gen++
	s.cache, s.cacheOK = Listing{}, false
	if s.alGen == nil {
		s.alGen = map[string]uint64{}
	}
	s.alGen[alias]++
	if f == nil {
		return
	}
	idx := make(map[string]store.Workspace, len(s.index)+len(f.Folders))
	for id, ws := range s.index {
		if ws.Alias != alias {
			idx[id] = ws
		}
	}
	for _, fo := range f.Folders {
		ws := folderWS(alias, fo)
		idx[ws.ID] = ws
	}
	s.index = idx
	s.saveFolderCacheLocked()
}

// mergeIndex junta, ao fim de uma listagem, o índice que ela montou com o índice atual. Máquina
// que mudou de pastas enquanto a listagem lia (alGen diferente do de antes) fica com o índice da
// mudança, porque a leitura dela pode ser mais velha. Máquina que não mudou leva a leitura nova.
// Máquina que saiu do store sai do índice. Chamado sob mu.
func (s *Service) mergeIndex(aliases []store.Alias, built map[string]store.Workspace, start map[string]uint64) map[string]store.Workspace {
	fresh := make(map[string]bool, len(aliases))
	for _, a := range aliases {
		fresh[a.Name] = s.alGen[a.Name] == start[a.Name]
	}
	out := make(map[string]store.Workspace, len(built))
	for id, ws := range s.index {
		if listed, ok := fresh[ws.Alias]; ok && !listed {
			out[id] = ws
		}
	}
	for id, ws := range built {
		if fresh[ws.Alias] {
			out[id] = ws
		}
	}
	return out
}

// folderWS é a pasta de uma máquina, como o resto do motor a vê.
func folderWS(alias string, fo registry.Folder) store.Workspace {
	return store.Workspace{ID: fo.ID, Label: fo.Label, Alias: alias, Dir: fo.Dir, Order: fo.Order}
}

// folderOrder são os índices de list na ordem do menu: Order, e por id no empate (a mesma de
// buildListing).
func folderOrder(list []registry.Folder) []int {
	idx := make([]int, len(list))
	for i := range idx {
		idx[i] = i
	}
	slices.SortFunc(idx, func(a, b int) int {
		return cmp.Or(cmp.Compare(list[a].Order, list[b].Order), strings.Compare(list[a].ID, list[b].ID))
	})
	return idx
}
