package api

import (
	"net/http"

	"pier/internal/store"
)

// getWall devolve os presets, os layouts salvos e a disposição atual do mural.
func (s *server) getWall(w http.ResponseWriter, r *http.Request) {
	st := s.d.Store.Get()
	writeJSON(w, http.StatusOK, map[string]any{
		"presets": store.WallPresets(),
		"layouts": nonNil(st.WallLayouts),
		"wall":    store.CurrentWall(st),
	})
}

// putWall grava a disposição do mural. Sem slots, grava lista vazia. Id de preset fixo antigo
// (aba aberta antes da atualização) grava o automático equivalente.
func (s *server) putWall(w http.ResponseWriter, r *http.Request) {
	var b struct {
		LayoutID string            `json:"layoutId"`
		Slots    []*store.WallSlot `json:"slots"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	wall := store.Wall{LayoutID: store.CanonicalWallID(b.LayoutID), Slots: nonNil(b.Slots)}
	err := s.d.Store.Update(func(st *store.State) error {
		if err := store.ValidateWall(*st, wall); err != nil {
			return badRequest(err.Error())
		}
		st.Wall = &wall
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"wall": wall})
}

// createWallLayout salva um layout novo. O nome não pode repetir o de outro layout salvo.
func (s *server) createWallLayout(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Name   string           `json:"name"`
		Cols   int              `json:"cols"`
		Rows   int              `json:"rows"`
		Merges []store.WallRect `json:"merges"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	var out store.WallLayout
	err := s.d.Store.Update(func(st *store.State) error {
		l, err := store.NewWallLayout(b.Name, b.Cols, b.Rows, nonNil(b.Merges))
		if err != nil {
			return badRequest(err.Error())
		}
		for _, x := range st.WallLayouts {
			if x.Name == l.Name {
				return conflict("já existe um layout com esse nome")
			}
		}
		st.WallLayouts = append(st.WallLayouts, l)
		out = l
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, out)
}

// deleteWallLayout apaga um layout salvo. Presets não são apagáveis. Se o layout está em
// uso, a disposição passa para o padrão e os quadros ficam como estão.
func (s *server) deleteWallLayout(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	err := s.d.Store.Update(func(st *store.State) error {
		idx := -1
		for i, l := range st.WallLayouts {
			if l.ID == id {
				idx = i
				break
			}
		}
		if idx < 0 {
			return notFound("layout não encontrado: " + id)
		}
		st.WallLayouts = append(st.WallLayouts[:idx:idx], st.WallLayouts[idx+1:]...)
		if st.Wall != nil && st.Wall.LayoutID == id {
			st.Wall.LayoutID = store.WallDefaultID
		}
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
