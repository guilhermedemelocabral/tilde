package api

import (
	"testing"

	"pier/internal/store"
)

// Criar, mover e apagar máquina descartam a listagem de sessões: sem isso, a próxima leitura da
// lista (dentro do prazo do cache) mostra a ordem de antes, e a máquina arrastada volta ao lugar.
func TestAliasRoutesInvalidateSessionsListing(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{
			{Name: "ryzen", User: "u", Host: "ryzen", Port: 22},
			{Name: "mini", User: "u", Host: "mini", Port: 22},
		}
	})
	steps := []struct {
		name, method, target, body string
		code                       int
	}{
		{"criar", "POST", "/api/aliases", `{"name":"nova","uri":"ssh://u@n.example"}`, 201},
		{"mover", "POST", "/api/aliases/ryzen/move", `{"delta":1}`, 204},
		{"apagar", "DELETE", "/api/aliases/nova", "", 204},
	}
	for _, st := range steps {
		before := e.sess.invalidated
		wantStatus(t, e.call(st.method, st.target, st.body), st.code)
		if e.sess.invalidated != before+1 {
			t.Fatalf("%s: Invalidate chamado %d vez(es), quer 1", st.name, e.sess.invalidated-before)
		}
	}
}
