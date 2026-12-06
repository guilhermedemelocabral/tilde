package store

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

func wantErr(t *testing.T, err error, sub string) {
	t.Helper()
	if sub == "" {
		if err != nil {
			t.Fatalf("erro inesperado: %v", err)
		}
		return
	}
	if err == nil {
		t.Fatalf("faltou erro com %q", sub)
	}
	if !strings.Contains(err.Error(), sub) {
		t.Fatalf("erro = %q, quer conter %q", err.Error(), sub)
	}
}

func wallSlot(ws, sid string) *WallSlot { return &WallSlot{WsID: ws, SID: sid} }

func TestWallPresets(t *testing.T) {
	presets := WallPresets()
	wantIDs := []string{"a1", "a2", "a3", "a4", "d2", "d3", "d4", "af", "bf"}
	wantRows := []int{1, 2, 3, 4, 2, 3, 4, 2, 2}
	if len(presets) != len(wantIDs) {
		t.Fatalf("len = %d, quer %d", len(presets), len(wantIDs))
	}
	for i, p := range presets {
		if p.ID != wantIDs[i] {
			t.Errorf("id[%d] = %q, quer %q", i, p.ID, wantIDs[i])
		}
		if !p.Auto {
			t.Errorf("preset %s sem auto", p.ID)
		}
		if p.Rows != wantRows[i] {
			t.Errorf("preset %s rows = %d, quer %d", p.ID, p.Rows, wantRows[i])
		}
		if err := ValidateWallLayout(p); err != nil {
			t.Errorf("preset %s inválido: %v", p.ID, err)
		}
		if p.Merges == nil {
			t.Errorf("preset %s com Merges nil", p.ID)
		}
		// d2..d4 e bf são os presets com o destaque 2×2 no canto; os demais não têm junção alguma.
		feature := strings.HasPrefix(p.ID, "d") || p.ID == "bf"
		if feature && !reflect.DeepEqual(p.Merges, []WallRect{{R: 0, C: 0, H: 2, W: 2}}) {
			t.Errorf("preset %s junções = %+v, quer o destaque 2×2 no canto", p.ID, p.Merges)
		}
		if !feature && len(p.Merges) != 0 {
			t.Errorf("preset %s com junções: %+v", p.ID, p.Merges)
		}
	}
}

func TestCanonicalWallID(t *testing.T) {
	cases := map[string]string{
		"p1": "a1", "p4": "a2", "g3x2": "a2", "p6": "d3", "p9": "a3", "g4x3": "a3",
		"p8": "d4", "p13": "d4", "p16": "a4", "g5x5": "a4",
		"a3": "a3", "d2": "d2", "c1": "c1", "": "",
	}
	for in, want := range cases {
		if got := CanonicalWallID(in); got != want {
			t.Errorf("CanonicalWallID(%q) = %q, quer %q", in, got, want)
		}
	}
}

func TestValidateWallLayout(t *testing.T) {
	cases := []struct {
		name   string
		layout WallLayout
		want   string
	}{
		{"1×1 sem junções", WallLayout{Cols: 1, Rows: 1}, ""},
		{"8×8 sem junções", WallLayout{Cols: 8, Rows: 8}, ""},
		{"cols 0", WallLayout{Cols: 0, Rows: 2}, "grade inválida: 0×2 (de 1×1 até 8×8)"},
		{"cols 9", WallLayout{Cols: 9, Rows: 2}, "grade inválida: 9×2"},
		{"junção 1×1", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{0, 0, 1, 1}}}, "junção 1 precisa de pelo menos 2 quadradinhos"},
		{"junção h0", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{0, 0, 0, 2}}}, "junção 1 precisa de pelo menos 2 quadradinhos"},
		{"junção fora", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{2, 2, 2, 2}}}, "junção 1 sai da grade"},
		{"junção negativa", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{-1, 0, 2, 2}}}, "junção 1 sai da grade"},
		{"junção altura negativa", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{0, 0, -1, 2}}}, "junção 1 precisa de pelo menos 2 quadradinhos"},
		{"R estoura int", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{R: math.MaxInt, C: 0, H: 1, W: 2}}}, "junção 1 sai da grade"},
		{"H e W de 2^32", WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{{R: 0, C: 0, H: 1 << 32, W: 1 << 32}}}, "junção 1 sai da grade"},
		{"junções sobrepostas", WallLayout{Cols: 4, Rows: 4, Merges: []WallRect{{0, 0, 2, 2}, {1, 1, 2, 2}}}, "junções 1 e 2 se sobrepõem"},
		{"junções encostadas", WallLayout{Cols: 4, Rows: 4, Merges: []WallRect{{0, 0, 2, 2}, {0, 2, 2, 2}}}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			wantErr(t, ValidateWallLayout(c.layout), c.want)
		})
	}
}

func TestWallTileCount(t *testing.T) {
	if got := WallTileCount(WallLayout{Cols: 4, Rows: 4, Merges: []WallRect{{0, 0, 2, 2}, {2, 0, 2, 2}}}); got != 10 {
		t.Errorf("4×4 com 2 junções = %d, quer 10", got)
	}
	if got := WallTileCount(WallLayout{Cols: 3, Rows: 3, Merges: []WallRect{}}); got != 9 {
		t.Errorf("3×3 vazio = %d, quer 9", got)
	}
}

func TestNewWallLayout(t *testing.T) {
	l, err := NewWallLayout("  Meu 3×2 ", 3, 2, nil)
	if err != nil {
		t.Fatal(err)
	}
	if l.Name != "Meu 3×2" {
		t.Errorf("Name = %q", l.Name)
	}
	if !regexp.MustCompile(`^[0-9a-f]{8}$`).MatchString(l.ID) {
		t.Errorf("ID = %q", l.ID)
	}
	if l.Merges == nil || len(l.Merges) != 0 {
		t.Errorf("Merges = %#v, quer slice vazio não nil", l.Merges)
	}

	_, err = NewWallLayout("   ", 3, 2, nil)
	wantErr(t, err, "dê um nome ao layout")
	_, err = NewWallLayout(strings.Repeat("ç", 41), 3, 2, nil)
	wantErr(t, err, "nome com mais de 40 caracteres")
	_, err = NewWallLayout("a\nb", 3, 2, nil)
	wantErr(t, err, "nome com caractere de controle")
	_, err = NewWallLayout("x", 1, 2, nil)
	wantErr(t, err, "grade base mínima é 2×2")
	_, err = NewWallLayout("x", 4, 4, []WallRect{{0, 0, 2, 2}, {1, 1, 2, 2}})
	wantErr(t, err, "se sobrepõem")
	_, err = NewWallLayout("x", 3, 3, []WallRect{{R: math.MaxInt, C: 0, H: 1, W: 2}})
	wantErr(t, err, "junção 1 sai da grade")
}

func TestValidateWall(t *testing.T) {
	st := State{WallLayouts: []WallLayout{{ID: "c1", Name: "3×2", Cols: 3, Rows: 2, Merges: []WallRect{}}}}
	cases := []struct {
		name string
		wall Wall
		want string
	}{
		{"preset com nulos", Wall{LayoutID: "d3", Slots: []*WallSlot{wallSlot("w1", "0000000a"), nil, wallSlot("w1", "0000000b")}}, ""},
		{"layout salvo vazio", Wall{LayoutID: "c1", Slots: []*WallSlot{}}, ""},
		{"layout desconhecido", Wall{LayoutID: "zz"}, `layout desconhecido: "zz"`},
		{"preset antigo não vale direto", Wall{LayoutID: "p4"}, `layout desconhecido: "p4"`},
		{"mais de 64", Wall{LayoutID: "a2", Slots: make([]*WallSlot, 65)}, "mural com mais de 64 quadros"},
		{"sid inválido", Wall{LayoutID: "a2", Slots: []*WallSlot{wallSlot("w1", "a;b")}}, "quadro 1: tarefa inválida"},
		{"wsId vazio", Wall{LayoutID: "a2", Slots: []*WallSlot{wallSlot("", "0000000a")}}, "quadro 1: tarefa inválida"},
		{"sessão repetida", Wall{LayoutID: "a2", Slots: []*WallSlot{wallSlot("w1", "0000000a"), wallSlot("w1", "0000000a")}}, "a tarefa w1/0000000a está em dois quadros"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			wantErr(t, ValidateWall(st, c.wall), c.want)
		})
	}
}

func TestCurrentWall(t *testing.T) {
	w := CurrentWall(State{})
	if w.LayoutID != "a2" {
		t.Errorf("LayoutID = %q, quer a2", w.LayoutID)
	}
	if w.Slots == nil || len(w.Slots) != 0 {
		t.Errorf("Slots = %#v, quer slice vazio não nil", w.Slots)
	}

	slots := []*WallSlot{wallSlot("w1", "s1")}
	w = CurrentWall(State{Wall: &Wall{LayoutID: "sumiu", Slots: slots}})
	if w.LayoutID != "a2" {
		t.Errorf("LayoutID = %q, quer a2", w.LayoutID)
	}
	if !reflect.DeepEqual(w.Slots, slots) {
		t.Errorf("Slots = %#v, quer %#v", w.Slots, slots)
	}

	// Preset antigo gravado antes dos automáticos: vira o automático equivalente, slots iguais.
	w = CurrentWall(State{Wall: &Wall{LayoutID: "p9", Slots: slots}})
	if w.LayoutID != "a3" {
		t.Errorf("LayoutID = %q, quer a3", w.LayoutID)
	}
	if !reflect.DeepEqual(w.Slots, slots) {
		t.Errorf("Slots = %#v, quer %#v", w.Slots, slots)
	}
}

func TestCloneStateCopiesWall(t *testing.T) {
	s, err := Open(tempStatePath(t))
	if err != nil {
		t.Fatal(err)
	}
	err = s.Update(func(st *State) error {
		st.WallLayouts = []WallLayout{{ID: "c1", Name: "3×2", Cols: 3, Rows: 2, Merges: []WallRect{{0, 0, 2, 1}}}}
		st.Wall = &Wall{LayoutID: "c1", Slots: []*WallSlot{wallSlot("w1", "s1"), nil}}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	g := s.Get()
	g.Wall.Slots[0].SID = "x"
	g.WallLayouts[0].Merges[0].R = 9
	g.Wall.LayoutID = "y"

	again := s.Get()
	if again.Wall.Slots[0].SID != "s1" {
		t.Errorf("SID = %q, quer s1", again.Wall.Slots[0].SID)
	}
	if again.WallLayouts[0].Merges[0].R != 0 {
		t.Errorf("R = %d, quer 0", again.WallLayouts[0].Merges[0].R)
	}
	if again.Wall.LayoutID != "c1" {
		t.Errorf("LayoutID = %q, quer c1", again.Wall.LayoutID)
	}
}

func TestOldStateWithoutWallLoads(t *testing.T) {
	path := tempStatePath(t)
	old := `{"version":1,"aliases":[],"workspaces":[],"launchers":[],"tokens":[],"hostKeys":[]}`
	if err := os.WriteFile(path, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Get()
	if st.Version != 1 {
		t.Errorf("Version = %d, quer 1", st.Version)
	}
	if st.Wall != nil {
		t.Errorf("Wall = %#v, quer nil", st.Wall)
	}
	if st.WallLayouts != nil {
		t.Errorf("WallLayouts = %#v, quer nil", st.WallLayouts)
	}
	if id := CurrentWall(st).LayoutID; id != "a2" {
		t.Errorf("LayoutID = %q, quer a2", id)
	}
}

func TestWallFieldsOmittedWhenEmpty(t *testing.T) {
	path := tempStatePath(t)
	if _, err := Open(path); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), `"wall`) {
		t.Errorf("state.json tem chave wall: %s", data)
	}
}

func TestWallRoundTrip(t *testing.T) {
	path := tempStatePath(t)
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	wallLayouts := []WallLayout{{ID: "c1", Name: "3×2", Cols: 3, Rows: 2, Merges: []WallRect{{0, 0, 2, 1}}}}
	wall := &Wall{LayoutID: "c1", Slots: []*WallSlot{wallSlot("w1", "s1"), nil}}
	err = s.Update(func(st *State) error {
		st.WallLayouts = wallLayouts
		st.Wall = wall
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	s2, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	got := s2.Get()
	if !reflect.DeepEqual(got.Wall, wall) {
		t.Errorf("Wall = %#v, quer %#v", got.Wall, wall)
	}
	if !reflect.DeepEqual(got.WallLayouts, wallLayouts) {
		t.Errorf("WallLayouts = %#v, quer %#v", got.WallLayouts, wallLayouts)
	}
}

func TestExportHasNoWall(t *testing.T) {
	st := State{
		WallLayouts: []WallLayout{{ID: "c1", Name: "3×2", Cols: 3, Rows: 2, Merges: []WallRect{}}},
		Wall:        &Wall{LayoutID: "c1", Slots: []*WallSlot{wallSlot("w1", "s1")}},
	}
	data, err := ExportJSON(st)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "wall") {
		t.Errorf("export tem wall: %s", data)
	}
}
