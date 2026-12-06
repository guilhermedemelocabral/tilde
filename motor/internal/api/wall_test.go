package api

import (
	"regexp"
	"strings"
	"testing"

	"pier/internal/store"
)

func TestWallGetDefaults(t *testing.T) {
	e := newEnv(t)
	rec := e.call("GET", "/api/wall", "")
	wantStatus(t, rec, 200)
	var body struct {
		Presets []store.WallLayout `json:"presets"`
		Layouts []store.WallLayout `json:"layouts"`
		Wall    store.Wall         `json:"wall"`
	}
	decode(t, rec, &body)
	if len(body.Presets) != 9 || body.Presets[0].ID != "a1" || !body.Presets[0].Auto {
		t.Fatalf("presets = %+v", body.Presets)
	}
	if fit := body.Presets[7]; fit.ID != "af" || !fit.Auto || len(fit.Merges) != 0 {
		t.Fatalf("preset de ajuste = %+v, quer af automático sem destaque", fit)
	}
	if last := body.Presets[8]; last.ID != "bf" || !last.Auto || len(last.Merges) != 1 {
		t.Fatalf("último preset = %+v, quer bf automático com destaque", last)
	}
	if !strings.Contains(rec.Body.String(), `"layouts":[]`) || !strings.Contains(rec.Body.String(), `"slots":[]`) {
		t.Fatalf("corpo sem listas vazias: %s", rec.Body.String())
	}
	if body.Wall.LayoutID != "a2" {
		t.Fatalf("wall.layoutId = %q", body.Wall.LayoutID)
	}
}

func TestWallPutRoundTrip(t *testing.T) {
	e := newEnv(t)
	wantStatus(t, e.call("PUT", "/api/wall",
		`{"layoutId":"d3","slots":[{"wsId":"w1","sid":"0000000a"},null,{"wsId":"w1","sid":"0000000b"}]}`), 200)
	rec := e.call("GET", "/api/wall", "")
	wantStatus(t, rec, 200)
	var body struct {
		Wall store.Wall `json:"wall"`
	}
	decode(t, rec, &body)
	if body.Wall.LayoutID != "d3" || len(body.Wall.Slots) != 3 {
		t.Fatalf("wall = %+v", body.Wall)
	}
	if body.Wall.Slots[1] != nil || body.Wall.Slots[2] == nil || body.Wall.Slots[2].SID != "0000000b" {
		t.Fatalf("slots = %+v", body.Wall.Slots)
	}
}

func TestWallPutWithoutSlotsWritesEmptyList(t *testing.T) {
	e := newEnv(t)
	rec := e.call("PUT", "/api/wall", `{"layoutId":"a1"}`)
	wantStatus(t, rec, 200)
	if !strings.Contains(rec.Body.String(), `"slots":[]`) {
		t.Fatalf("resposta sem slots []: %s", rec.Body.String())
	}
}

// Uma aba aberta antes da atualização ainda manda o id antigo: grava o automático equivalente.
func TestWallPutLegacyID(t *testing.T) {
	e := newEnv(t)
	rec := e.call("PUT", "/api/wall", `{"layoutId":"p6","slots":[]}`)
	wantStatus(t, rec, 200)
	if !strings.Contains(rec.Body.String(), `"layoutId":"d3"`) {
		t.Fatalf("resposta = %s", rec.Body.String())
	}
	var body struct {
		Wall store.Wall `json:"wall"`
	}
	decode(t, e.call("GET", "/api/wall", ""), &body)
	if body.Wall.LayoutID != "d3" {
		t.Fatalf("wall.layoutId = %q, quer d3", body.Wall.LayoutID)
	}
}

func TestWallPutRejects(t *testing.T) {
	e := newEnv(t)
	nulls := strings.TrimSuffix(strings.Repeat("null,", 65), ",")
	cases := map[string]string{
		"layout desconhecido": `{"layoutId":"zz","slots":[]}`,
		"muitos quadros":      `{"layoutId":"a2","slots":[` + nulls + `]}`,
		"sessão repetida":     `{"layoutId":"a2","slots":[{"wsId":"w1","sid":"0000000a"},{"wsId":"w1","sid":"0000000a"}]}`,
		"sid inválido":        `{"layoutId":"a2","slots":[{"wsId":"w1","sid":"a;b"}]}`,
		"corpo quebrado":      `{`,
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			wantError(t, e.call("PUT", "/api/wall", body), 400, "invalid")
		})
	}
	msg := wantError(t, e.call("PUT", "/api/wall", `{"layoutId":"zz","slots":[]}`), 400, "invalid")
	if !strings.Contains(msg, "layout desconhecido") {
		t.Fatalf("mensagem = %q", msg)
	}
}

func TestWallLayoutCreateAndUse(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/wall/layouts",
		`{"name":"  Meu 3×2 ","cols":3,"rows":2,"merges":[{"r":0,"c":0,"h":2,"w":1}]}`)
	wantStatus(t, rec, 201)
	var l store.WallLayout
	decode(t, rec, &l)
	if l.Name != "Meu 3×2" || !regexp.MustCompile(`^[0-9a-f]{8}$`).MatchString(l.ID) {
		t.Fatalf("layout = %+v", l)
	}
	rec = e.call("GET", "/api/wall", "")
	wantStatus(t, rec, 200)
	var body struct {
		Layouts []store.WallLayout `json:"layouts"`
	}
	decode(t, rec, &body)
	if len(body.Layouts) != 1 {
		t.Fatalf("layouts = %+v", body.Layouts)
	}
	wantStatus(t, e.call("PUT", "/api/wall", `{"layoutId":"`+l.ID+`","slots":[]}`), 200)
}

func TestWallLayoutCreateRejects(t *testing.T) {
	e := newEnv(t)
	cases := map[string]string{
		"cols 1":              `{"name":"a","cols":1,"rows":2,"merges":[]}`,
		"cols 9":              `{"name":"a","cols":9,"rows":2,"merges":[]}`,
		"junções sobrepostas": `{"name":"a","cols":3,"rows":3,"merges":[{"r":0,"c":0,"h":2,"w":2},{"r":1,"c":1,"h":2,"w":1}]}`,
		"junção fora":         `{"name":"a","cols":3,"rows":3,"merges":[{"r":2,"c":2,"h":2,"w":2}]}`,
		"junção 1×1":          `{"name":"a","cols":3,"rows":3,"merges":[{"r":0,"c":0,"h":1,"w":1}]}`,
		"nome vazio":          `{"name":"   ","cols":2,"rows":2,"merges":[]}`,
		"nome longo":          `{"name":"` + strings.Repeat("a", 41) + `","cols":2,"rows":2,"merges":[]}`,
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			wantError(t, e.call("POST", "/api/wall/layouts", body), 400, "invalid")
		})
	}
	wantStatus(t, e.call("POST", "/api/wall/layouts", `{"name":"dup","cols":2,"rows":2}`), 201)
	msg := wantError(t, e.call("POST", "/api/wall/layouts", `{"name":"dup","cols":2,"rows":2}`), 409, "conflict")
	if msg != "já existe um layout com esse nome" {
		t.Fatalf("mensagem = %q", msg)
	}
}

func TestWallLayoutDeleteResetsWall(t *testing.T) {
	e := newEnv(t)
	rec := e.call("POST", "/api/wall/layouts", `{"name":"tmp","cols":2,"rows":2}`)
	wantStatus(t, rec, 201)
	var l store.WallLayout
	decode(t, rec, &l)
	wantStatus(t, e.call("PUT", "/api/wall",
		`{"layoutId":"`+l.ID+`","slots":[{"wsId":"w1","sid":"0000000a"}]}`), 200)

	wantStatus(t, e.call("DELETE", "/api/wall/layouts/"+l.ID, ""), 204)
	rec = e.call("GET", "/api/wall", "")
	wantStatus(t, rec, 200)
	var body struct {
		Layouts []store.WallLayout `json:"layouts"`
		Wall    store.Wall         `json:"wall"`
	}
	decode(t, rec, &body)
	if len(body.Layouts) != 0 || body.Wall.LayoutID != "a2" || len(body.Wall.Slots) != 1 ||
		body.Wall.Slots[0] == nil || body.Wall.Slots[0].SID != "0000000a" {
		t.Fatalf("depois do delete: layouts=%+v wall=%+v", body.Layouts, body.Wall)
	}
	wantError(t, e.call("DELETE", "/api/wall/layouts/"+l.ID, ""), 404, "not_found")
	wantError(t, e.call("DELETE", "/api/wall/layouts/a2", ""), 404, "not_found")
}

func TestWallNeedsToken(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.do("GET", "/api/wall", "", ""), 401, "unauthorized")
}
