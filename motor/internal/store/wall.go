package store

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// WallRect é uma junção: canto de cima à esquerda (R, C), altura em linhas (H) e
// largura em colunas (W).
type WallRect struct {
	R int `json:"r"`
	C int `json:"c"`
	H int `json:"h"`
	W int `json:"w"`
}

// WallLayout é uma grade base com junções. Presets e layouts salvos usam o mesmo formato.
// Auto: a tela calcula as colunas (Rows fica; Cols e Merges são o desenho padrão, usado até a
// tela medir). Com junção, ela é o destaque 2×2 no canto de cima à esquerda.
type WallLayout struct {
	ID     string     `json:"id"`
	Name   string     `json:"name"`
	Cols   int        `json:"cols"`
	Rows   int        `json:"rows"`
	Merges []WallRect `json:"merges"`
	Auto   bool       `json:"auto,omitempty"`
}

// WallSlot é uma sessão num quadro do mural.
type WallSlot struct {
	WsID string `json:"wsId"`
	SID  string `json:"sid"`
}

// Wall é a disposição do mural: o layout e os quadros, na ordem dos quadros do layout.
// Slots nil em uma posição é quadro vazio.
type Wall struct {
	LayoutID string      `json:"layoutId"`
	Slots    []*WallSlot `json:"slots"`
}

const (
	WallMaxSide   = 8
	WallMaxSlots  = 64
	WallMaxName   = 40 // runas
	WallDefaultID = "a2"
)

var wallIDRe = regexp.MustCompile(`^[0-9A-Za-z_-]{1,64}$`)

// WallPresets são os layouts prontos, nesta ordem. Merges nunca é nil. Todos são automáticos:
// a1..a4 têm de 1 a 4 linhas; d2..d4 são os mesmos com o primeiro quadro em destaque (2×2);
// af resolve linhas e colunas a partir das sessões na tela (a tela calcula os dois, e a célula
// pode ficar quadrada — ver FIT_ID e fitDims em ui/src/wall-fit.ts); bf é o af com o primeiro
// quadro em destaque. Cols/Rows dos dois são só o desenho padrão até a tela medir.
func WallPresets() []WallLayout {
	feature := func() []WallRect { return []WallRect{{R: 0, C: 0, H: 2, W: 2}} }
	return []WallLayout{
		{ID: "a1", Name: "1 linha", Cols: 1, Rows: 1, Merges: []WallRect{}, Auto: true},
		{ID: "a2", Name: "2 linhas", Cols: 2, Rows: 2, Merges: []WallRect{}, Auto: true},
		{ID: "a3", Name: "3 linhas", Cols: 3, Rows: 3, Merges: []WallRect{}, Auto: true},
		{ID: "a4", Name: "4 linhas", Cols: 4, Rows: 4, Merges: []WallRect{}, Auto: true},
		{ID: "d2", Name: "2 linhas com destaque", Cols: 3, Rows: 2, Merges: feature(), Auto: true},
		{ID: "d3", Name: "3 linhas com destaque", Cols: 3, Rows: 3, Merges: feature(), Auto: true},
		{ID: "d4", Name: "4 linhas com destaque", Cols: 4, Rows: 4, Merges: feature(), Auto: true},
		{ID: "af", Name: "Ajustar às tarefas", Cols: 2, Rows: 2, Merges: []WallRect{}, Auto: true},
		{ID: "bf", Name: "Ajustar com destaque", Cols: 3, Rows: 2, Merges: feature(), Auto: true},
	}
}

// legacyWallIDs leva os presets fixos de antes ao automático mais parecido.
var legacyWallIDs = map[string]string{
	"p1": "a1", "p4": "a2", "g3x2": "a2", "p6": "d3", "p9": "a3", "g4x3": "a3",
	"p8": "d4", "p13": "d4", "p16": "a4", "g5x5": "a4",
}

// CanonicalWallID troca o id de um preset fixo antigo pelo automático equivalente. Outro id
// volta como veio.
func CanonicalWallID(id string) string {
	if to, ok := legacyWallIDs[id]; ok {
		return to
	}
	return id
}

// ValidateWallLayout aplica as regras do Modelo do mural. Não olha ID nem Name.
// Devolve o primeiro erro.
func ValidateWallLayout(l WallLayout) error {
	if l.Cols < 1 || l.Cols > WallMaxSide || l.Rows < 1 || l.Rows > WallMaxSide {
		return fmt.Errorf("grade inválida: %d×%d (de 1×1 até 8×8)", l.Cols, l.Rows)
	}
	// owner[r][c] guarda o número (de 1) da junção que cobre a célula; 0 é livre.
	owner := make([][]int, l.Rows)
	for r := range owner {
		owner[r] = make([]int, l.Cols)
	}
	for k, m := range l.Merges {
		i := k + 1
		// Sem multiplicar nem somar ints vindos de fora: H*W e R+H podem estourar int.
		if m.H < 1 || m.W < 1 || (m.H == 1 && m.W == 1) {
			return fmt.Errorf("junção %d precisa de pelo menos 2 quadradinhos", i)
		}
		if m.R < 0 || m.C < 0 || m.H > l.Rows-m.R || m.W > l.Cols-m.C {
			return fmt.Errorf("junção %d sai da grade", i)
		}
		for r := m.R; r < m.R+m.H; r++ {
			for c := m.C; c < m.C+m.W; c++ {
				if j := owner[r][c]; j != 0 {
					return fmt.Errorf("junções %d e %d se sobrepõem", j, i)
				}
				owner[r][c] = i
			}
		}
	}
	return nil
}

// WallTileCount conta os quadros de um layout válido: células fora de junções mais uma por junção.
func WallTileCount(l WallLayout) int {
	n := l.Cols*l.Rows + len(l.Merges)
	for _, m := range l.Merges {
		n -= m.H * m.W
	}
	return n
}

// NewWallLayout cria um layout salvo com ID novo, depois de validar nome e grade.
func NewWallLayout(name string, cols, rows int, merges []WallRect) (WallLayout, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return WallLayout{}, fmt.Errorf("dê um nome ao layout")
	}
	if utf8.RuneCountInString(name) > WallMaxName {
		return WallLayout{}, fmt.Errorf("nome com mais de %d caracteres", WallMaxName)
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return WallLayout{}, fmt.Errorf("nome com caractere de controle")
		}
	}
	if cols < 2 || rows < 2 {
		return WallLayout{}, fmt.Errorf("grade base mínima é 2×2")
	}
	m := make([]WallRect, 0, len(merges))
	m = append(m, merges...)
	l := WallLayout{ID: NewID(), Name: name, Cols: cols, Rows: rows, Merges: m}
	if err := ValidateWallLayout(l); err != nil {
		return WallLayout{}, err
	}
	return l, nil
}

// FindWallLayout procura o id primeiro entre os presets e depois nos layouts salvos.
func FindWallLayout(st State, id string) (WallLayout, bool) {
	for _, p := range WallPresets() {
		if p.ID == id {
			return p, true
		}
	}
	for _, l := range st.WallLayouts {
		if l.ID == id {
			return l, true
		}
	}
	return WallLayout{}, false
}

// ValidateWall confere layout, tamanho da lista, formato das sessões e repetição.
func ValidateWall(st State, w Wall) error {
	if _, ok := FindWallLayout(st, w.LayoutID); !ok {
		return fmt.Errorf("layout desconhecido: %q", w.LayoutID)
	}
	if len(w.Slots) > WallMaxSlots {
		return fmt.Errorf("mural com mais de %d quadros", WallMaxSlots)
	}
	seen := map[string]bool{}
	for i, s := range w.Slots {
		if s == nil {
			continue
		}
		if !wallIDRe.MatchString(s.WsID) || !wallIDRe.MatchString(s.SID) {
			return fmt.Errorf("quadro %d: tarefa inválida", i+1)
		}
		key := s.WsID + "/" + s.SID
		if seen[key] {
			return fmt.Errorf("a tarefa %s/%s está em dois quadros", s.WsID, s.SID)
		}
		seen[key] = true
	}
	return nil
}

// CurrentWall devolve a disposição salva como cópia. Preset fixo antigo vira o automático
// equivalente; sem disposição, ou com layout que não existe mais, o layout vira WallDefaultID.
// Os slots ficam como estão.
func CurrentWall(st State) Wall {
	if st.Wall == nil {
		return Wall{LayoutID: WallDefaultID, Slots: []*WallSlot{}}
	}
	w := Wall{LayoutID: CanonicalWallID(st.Wall.LayoutID), Slots: make([]*WallSlot, 0, len(st.Wall.Slots))}
	for _, s := range st.Wall.Slots {
		if s == nil {
			w.Slots = append(w.Slots, nil)
			continue
		}
		c := *s
		w.Slots = append(w.Slots, &c)
	}
	if _, ok := FindWallLayout(st, w.LayoutID); !ok {
		w.LayoutID = WallDefaultID
	}
	return w
}

// cloneWallLayouts copia a lista e as junções de cada layout. nil continua nil.
func cloneWallLayouts(in []WallLayout) []WallLayout {
	if in == nil {
		return nil
	}
	out := make([]WallLayout, len(in))
	for i, l := range in {
		l.Merges = append([]WallRect{}, l.Merges...)
		out[i] = l
	}
	return out
}

// cloneWall copia a disposição e cada sessão dela. nil continua nil.
func cloneWall(in *Wall) *Wall {
	if in == nil {
		return nil
	}
	out := &Wall{LayoutID: in.LayoutID}
	if in.Slots != nil {
		out.Slots = make([]*WallSlot, len(in.Slots))
		for i, s := range in.Slots {
			if s != nil {
				c := *s
				out.Slots[i] = &c
			}
		}
	}
	return out
}
