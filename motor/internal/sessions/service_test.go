package sessions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"pier/internal/registry"
	"pier/internal/status"
	"pier/internal/store"
	"pier/internal/tmux"
)

const (
	ryzen = "ryzen"
	mini  = "mini"
)

// fixture: w1 e w2 em ryzen (/home/u/p e /home/u/q); w3 em mini (/srv/m).
type fixture struct {
	t     *testing.T
	svc   *Service
	fake  *fakeHost
	clock *fakeClock
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	return newFixtureWith(t, []store.Alias{
		{Name: ryzen, User: "u", Host: "ryzen", Port: 22},
		{Name: mini, User: "u", Host: "mini", Port: 22},
	}, []store.Workspace{
		{ID: "w1", Label: "p", Alias: ryzen, Dir: "/home/u/p", Order: 0},
		{ID: "w2", Label: "q", Alias: ryzen, Dir: "/home/u/q", Order: 1},
		{ID: "w3", Label: "m", Alias: mini, Dir: "/srv/m", Order: 2},
	})
}

// newFixtureWith monta o serviço sobre as máquinas (aliases) e os workspaces legados dados.
func newFixtureWith(t *testing.T, aliases []store.Alias, legacy []store.Workspace) *fixture {
	t.Helper()
	clock := &fakeClock{t: time.Unix(1_800_000_000, 0)}
	fake := newFakeHost(clock.Now)
	st, err := store.Open(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	err = st.Update(func(s *store.State) error {
		s.Aliases = aliases
		s.Workspaces = legacy
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var idMu sync.Mutex
	n := 0
	svc := &Service{
		Store:  st,
		Runner: fake,
		Now:    clock.Now,
		NewID: func() string {
			idMu.Lock()
			defer idMu.Unlock()
			n++
			return fmt.Sprintf("%08x", n)
		},
	}
	return &fixture{t: t, svc: svc, fake: fake, clock: clock}
}

func (fx *fixture) create(wsID, launcher string) Session {
	fx.t.Helper()
	s, err := fx.svc.Create(context.Background(), wsID, launcher, 80, 24)
	if err != nil {
		fx.t.Fatalf("Create(%s, %s): %v", wsID, launcher, err)
	}
	return s
}

// listing faz uma listagem e espera as gravações de título em segundo plano que ela deixou:
// assim o registro que o teste lê já é o de depois da gravação.
func (fx *fixture) listing() Listing {
	fx.t.Helper()
	l, err := fx.svc.List(context.Background())
	if err != nil {
		fx.t.Fatalf("List: %v", err)
	}
	fx.svc.titleWG.Wait()
	return l
}

func (fx *fixture) list() []WorkspaceView {
	fx.t.Helper()
	return fx.listing().Workspaces
}

func viewOf(t *testing.T, vs []WorkspaceView, wsID string) WorkspaceView {
	t.Helper()
	for _, v := range vs {
		if v.Workspace.ID == wsID {
			return v
		}
	}
	t.Fatalf("workspace %s ausente na listagem", wsID)
	return WorkspaceView{}
}

func TestCreateThenListShowsWorking(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 1 {
		t.Fatalf("Sessions = %d, quer 1", len(v.Sessions))
	}
	got := v.Sessions[0]
	if got.ID != s.ID || got.State != status.Working || got.Label != "claude" {
		t.Fatalf("sessão = %+v, quer id %s, working, label claude", got, s.ID)
	}
}

func TestSecondClaudeGetsNumberedLabel(t *testing.T) {
	fx := newFixture(t)
	fx.create("w1", "claude")
	s2 := fx.create("w1", "claude")
	if s2.Label != "claude 2" {
		t.Fatalf("Label = %q, quer %q", s2.Label, "claude 2")
	}
	s3 := fx.create("w1", "claude")
	if s3.Label != "claude 3" {
		t.Fatalf("Label = %q, quer %q", s3.Label, "claude 3")
	}
}

func TestShellSessionHasNoSendKeys(t *testing.T) {
	fx := newFixture(t)
	fx.create("w1", "shell")
	for _, c := range fx.fake.commands(ryzen) {
		if strings.HasPrefix(c, sendKeysPrefix) {
			t.Fatalf("lançador shell não deveria mandar teclas: %q", c)
		}
	}
	if got := viewOf(t, fx.list(), "w1").Sessions[0].State; got != status.Shell {
		t.Fatalf("State = %q, quer %q", got, status.Shell)
	}
}

func TestWaitingAfterWindow(t *testing.T) {
	fx := newFixture(t)
	fx.create("w1", "claude")
	fx.clock.Advance(4 * time.Second)
	if got := viewOf(t, fx.list(), "w1").Sessions[0].State; got != status.Waiting {
		t.Fatalf("State = %q, quer %q", got, status.Waiting)
	}
}

func TestArchiveKillsAndMoves(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	if err := fx.svc.Archive(context.Background(), "w1", s.ID); err != nil {
		t.Fatalf("Archive: %v", err)
	}
	if fx.fake.hasPane(ryzen, s.ID) {
		t.Fatal("painel ainda existe depois de Archive")
	}
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 0 {
		t.Fatalf("Sessions = %d, quer 0", len(v.Sessions))
	}
	if len(v.Archived) != 1 || v.Archived[0].ID != s.ID {
		t.Fatalf("Archived = %+v, quer a sessão %s", v.Archived, s.ID)
	}
	if v.Archived[0].State != "" {
		t.Fatalf("arquivada com State %q, quer vazio", v.Archived[0].State)
	}
}

func TestReopenUsesResume(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	ctx := context.Background()
	if err := fx.svc.Archive(ctx, "w1", s.ID); err != nil {
		t.Fatalf("Archive: %v", err)
	}
	if err := fx.svc.Reopen(ctx, "w1", s.ID); err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	sent := fx.fake.sent(ryzen, s.ID)
	if len(sent) == 0 || sent[len(sent)-1] != "claude --continue" {
		t.Fatalf("textos enviados = %q, o último deveria ser %q", sent, "claude --continue")
	}
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 1 || len(v.Archived) != 0 || v.Sessions[0].State != status.Working {
		t.Fatalf("depois de Reopen: Sessions=%+v Archived=%+v", v.Sessions, v.Archived)
	}
}

func TestInterruptedWhenPaneMissing(t *testing.T) {
	fx := newFixture(t)
	fx.fake.seed(t, ryzen, registry.Entry{
		ID: "dead0001", Dir: "/home/u/p", Cmd: "claude", Label: "claude", Created: fx.clock.Now(),
	})
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 1 || v.Sessions[0].State != status.Interrupted {
		t.Fatalf("Sessions = %+v, quer uma interrompida", v.Sessions)
	}
}

func TestEndRemovesEverything(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	ctx := context.Background()
	if err := fx.svc.End(ctx, "w1", s.ID); err != nil {
		t.Fatalf("End: %v", err)
	}
	if fx.fake.hasPane(ryzen, s.ID) {
		t.Fatal("painel ainda existe depois de End")
	}
	if n := len(fx.fake.entries(t, ryzen)); n != 0 {
		t.Fatalf("registro tem %d entradas, quer 0", n)
	}
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 0 || len(v.Archived) != 0 {
		t.Fatalf("ainda listada: Sessions=%+v Archived=%+v", v.Sessions, v.Archived)
	}
	if err := fx.svc.End(ctx, "w1", s.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("segundo End: erro = %v, quer ErrNotFound", err)
	}
}

func TestMoveSwapsOrder(t *testing.T) {
	fx := newFixture(t)
	a := fx.create("w1", "shell")
	b := fx.create("w1", "shell")
	c := fx.create("w1", "shell")
	if err := fx.svc.Move(context.Background(), "w1", b.ID, -1); err != nil {
		t.Fatalf("Move: %v", err)
	}
	var got []string
	for _, s := range viewOf(t, fx.list(), "w1").Sessions {
		got = append(got, s.ID)
	}
	want := []string{b.ID, a.ID, c.ID}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("ordem = %v, quer %v", got, want)
	}
}

func TestCreateRollsBackWhenTmuxFails(t *testing.T) {
	fx := newFixture(t)
	fx.fake.with(ryzen, func(m *fakeMachine) { m.newSessionFail = true })
	_, err := fx.svc.Create(context.Background(), "w1", "claude", 80, 24)
	if err == nil {
		t.Fatal("Create deveria falhar quando o tmux falha")
	}
	if n := len(fx.fake.entries(t, ryzen)); n != 0 {
		t.Fatalf("registro tem %d entradas depois da falha, quer 0", n)
	}
}

func TestNoTmuxMessage(t *testing.T) {
	fx := newFixture(t)
	fx.fake.with(ryzen, func(m *fakeMachine) { m.noTmux = true })
	vs := fx.list()
	want := "tmux não instalado em ryzen: sudo apt-get install -y tmux"
	for _, id := range []string{"w1", "w2"} {
		if got := viewOf(t, vs, id).Error; got != want {
			t.Fatalf("%s Error = %q, quer %q", id, got, want)
		}
	}
	if got := viewOf(t, vs, "w3").Error; got != "" {
		t.Fatalf("mini (sem tmux ausente) Error = %q, quer vazio", got)
	}
}

func TestOfflineHostDoesNotBlockOthers(t *testing.T) {
	fx := newFixture(t)
	fx.create("w1", "claude")
	fx.fake.with(mini, func(m *fakeMachine) { m.delay = time.Hour })

	start := time.Now()
	l, err := fx.svc.List(context.Background())
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if elapsed >= 6*time.Second {
		t.Fatalf("List levou %v, quer menos de 6 s", elapsed)
	}
	if got := viewOf(t, l.Workspaces, "w1").Sessions; len(got) != 1 {
		t.Fatalf("ryzen Sessions = %d, quer 1", len(got))
	}
	w3 := viewOf(t, l.Workspaces, "w3")
	if w3.Error != "sem conexão: timeout" {
		t.Fatalf("mini Error = %q, quer %q", w3.Error, "sem conexão: timeout")
	}
	if w3.Sessions == nil || len(w3.Sessions) != 0 || w3.Archived == nil {
		t.Fatalf("mini com listas não vazias ou nulas: %+v", w3)
	}
}

func TestNotFound(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	if _, err := fx.svc.Create(ctx, "nope", "claude", 80, 24); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Create com workspace inexistente: %v", err)
	}
	if _, err := fx.svc.Create(ctx, "w1", "nolauncher", 80, 24); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Create com lançador inexistente: %v", err)
	}
	if err := fx.svc.Archive(ctx, "w1", "00000099"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Archive com sessão inexistente: %v", err)
	}
	if _, _, err := fx.svc.Attach(context.Background(), "w9", "00000001", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Attach com workspace inexistente: %v", err)
	}
}

// O texto que chega à tela concorda com o gênero do substantivo (tarefa e pasta: "não encontrada"; projeto:
// "não encontrado") e errors.Is(err, ErrNotFound) segue valendo para quem decide o status.
func TestNotFoundTextoConcordaComOGenero(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	_, errProj := fx.svc.Create(ctx, "nope", "claude", 80, 24)
	errTask := fx.svc.Archive(ctx, "w1", "00000099")
	_, _, errBad := fx.svc.Attach(ctx, "w1", "x;y", false)
	cases := []struct {
		name string
		err  error
		want string
	}{
		{"projeto inexistente", errProj, `projeto "nope" não encontrado`},
		{"tarefa inexistente", errTask, `tarefa "00000099" não encontrada`},
		{"id de tarefa inválido", errBad, `tarefa "x;y" não encontrada`},
		{"tarefa", notFound(nounTask, "0000000a"), `tarefa "0000000a" não encontrada`},
		{"pasta", notFound(nounFolder, "f9"), `pasta "f9" não encontrada`},
		{"projeto", notFound(nounProject, "w9"), `projeto "w9" não encontrado`},
	}
	for _, c := range cases {
		if !errors.Is(c.err, ErrNotFound) {
			t.Errorf("%s: %v não é ErrNotFound", c.name, c.err)
		}
		if got := c.err.Error(); got != c.want {
			t.Errorf("%s: texto %q, quer %q", c.name, got, c.want)
		}
	}
	// Embrulhado por quem chama, continua sendo ErrNotFound.
	if !errors.Is(fmt.Errorf("ao abrir: %w", notFound(nounTask, "1")), ErrNotFound) {
		t.Error("notFound embrulhado perdeu o ErrNotFound")
	}
	// Outros erros não casam por engano.
	if errors.Is(ErrInvalidMove, ErrNotFound) || errors.Is(notFound(nounTask, "1"), ErrConflict) {
		t.Error("errors.Is casou com o erro errado")
	}
}

func TestInvalidIDIsRejectedWithoutRemoteCall(t *testing.T) {
	// O id entra sem aspas nos comandos tmux: um id hostil nunca pode chegar ao shell.
	fx := newFixture(t)
	before := len(fx.fake.commands(ryzen))
	err := fx.svc.End(context.Background(), "w1", "x; rm -rf ~")
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("End com id hostil: erro = %v, quer ErrNotFound", err)
	}
	if _, _, err := fx.svc.Attach(context.Background(), "w1", "x;y", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Attach com id hostil: erro = %v, quer ErrNotFound", err)
	}
	if after := len(fx.fake.commands(ryzen)); after != before {
		t.Fatalf("chamadas remotas com id inválido: %d", after-before)
	}
}

func TestListCacheInvalidated(t *testing.T) {
	fx := newFixture(t)
	fx.svc.CacheFor = time.Minute
	if n := len(viewOf(t, fx.list(), "w1").Sessions); n != 0 {
		t.Fatalf("Sessions = %d, quer 0", n)
	}
	// Mudança feita fora do serviço: o cache ainda devolve a leitura antiga.
	fx.fake.seed(t, ryzen, registry.Entry{ID: "dead0001", Dir: "/home/u/p", Label: "claude"})
	if n := len(viewOf(t, fx.list(), "w1").Sessions); n != 0 {
		t.Fatalf("cache não segurou a leitura: Sessions = %d", n)
	}
	// Mutação pelo serviço invalida o cache.
	fx.create("w1", "claude")
	if n := len(viewOf(t, fx.list(), "w1").Sessions); n != 2 {
		t.Fatalf("depois de Create: Sessions = %d, quer 2", n)
	}
}

func TestListReportsWindowSize(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 1 || v.Sessions[0].Cols != 80 || v.Sessions[0].Rows != 24 {
		t.Fatalf("Sessions = %+v, quer 80x24", v.Sessions)
	}
	fx.fake.with(ryzen, func(m *fakeMachine) { delete(m.panes, tmux.SessionName(s.ID)) })
	v = viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 1 || v.Sessions[0].State != status.Interrupted {
		t.Fatalf("Sessions = %+v, quer uma interrompida", v.Sessions)
	}
	if v.Sessions[0].Cols != 0 || v.Sessions[0].Rows != 0 {
		t.Fatalf("interrompida com tamanho %dx%d, quer 0x0", v.Sessions[0].Cols, v.Sessions[0].Rows)
	}
}

func TestEmptyListsSerializeAsArrays(t *testing.T) {
	fx := newFixture(t)
	fx.fake.with(ryzen, func(m *fakeMachine) { m.noTmux = true })
	v := viewOf(t, fx.list(), "w1")
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	js := string(b)
	if !strings.Contains(js, `"sessions":[]`) || !strings.Contains(js, `"archived":[]`) {
		t.Fatalf("JSON sem arrays vazios: %s", js)
	}
}

// addAgent põe na máquina ryzen um painel pier com a tela dada e o registro dela.
func (fx *fixture) addAgent(id, screen string) {
	fx.t.Helper()
	fx.fake.with(ryzen, func(m *fakeMachine) {
		m.panes[tmux.SessionName(id)] = &fakePane{activity: fx.clock.Now(), command: "agy", screen: screen}
	})
	fx.fake.seed(fx.t, ryzen, registry.Entry{ID: id, Dir: "/home/u/p", Cmd: "agy", Label: "agy", Created: fx.clock.Now()})
}

// setScreen troca o que está visível no painel, sem mexer na atividade.
func (fx *fixture) setScreen(id, screen string) {
	fx.fake.with(ryzen, func(m *fakeMachine) { m.panes[tmux.SessionName(id)].screen = screen })
}

// touch faz o painel ter saída agora, como o agy faz ao redesenhar o quadro.
func (fx *fixture) touch(id string) {
	fx.fake.with(ryzen, func(m *fakeMachine) { m.panes[tmux.SessionName(id)].activity = fx.clock.Now() })
}

func (fx *fixture) stateOf(id string) status.State {
	fx.t.Helper()
	for _, s := range viewOf(fx.t, fx.list(), "w1").Sessions {
		if s.ID == id {
			return s.State
		}
	}
	fx.t.Fatalf("sessão %s ausente da listagem", id)
	return ""
}

// agy redesenha o mesmo quadro parado: a saída é recente, mas a tela não muda. Não é trabalho.
func TestIdleRedrawWithFreshOutputIsWaiting(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "quadro")
	if got := fx.stateOf("00000001"); got != status.Waiting {
		t.Fatalf("primeira consulta = %q, quer waiting (sem linha de base)", got)
	}
	fx.clock.Advance(2 * time.Second)
	fx.touch("00000001")
	if got := fx.stateOf("00000001"); got != status.Waiting {
		t.Fatalf("2 s depois, mesma tela e saída recente = %q, quer waiting", got)
	}
}

// Create e Reopen já contam a sessão como em mudança: o primeiro List mostra trabalhando.
func TestNewSessionStartsWorkingUntilScreenSettles(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	if got := fx.stateOf(s.ID); got != status.Working {
		t.Fatalf("logo depois de Create = %q, quer working", got)
	}
}

func TestContentBaselineDroppedWhenSessionEnds(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	fx.list()
	if _, ok := fx.svc.content[s.ID]; !ok {
		t.Fatal("sem linha de base depois de List")
	}
	if err := fx.svc.End(context.Background(), "w1", s.ID); err != nil {
		t.Fatalf("End: %v", err)
	}
	fx.list()
	if _, ok := fx.svc.content[s.ID]; ok {
		t.Fatal("linha de base de sessão encerrada continuou no serviço")
	}
}

func TestContentBaselineKeptWhileHostOffline(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	fx.list()
	fx.fake.with(ryzen, func(m *fakeMachine) { m.err = errors.New("ssh: sem resposta") })
	fx.list()
	if _, ok := fx.svc.content[s.ID]; !ok {
		t.Fatal("máquina fora do ar apagou a linha de base")
	}
}

func TestMoveImpossibleIsErrInvalidMove(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	a := fx.create("w1", "shell")
	b := fx.create("w1", "shell")
	if err := fx.svc.Move(ctx, "w1", a.ID, -1); !errors.Is(err, ErrInvalidMove) {
		t.Fatalf("subir o primeiro: erro = %v, quer ErrInvalidMove", err)
	}
	if err := fx.svc.Move(ctx, "w1", b.ID, 1); !errors.Is(err, ErrInvalidMove) {
		t.Fatalf("descer o último: erro = %v, quer ErrInvalidMove", err)
	}
	if err := fx.svc.Archive(ctx, "w1", b.ID); err != nil {
		t.Fatalf("Archive: %v", err)
	}
	if err := fx.svc.Move(ctx, "w1", b.ID, -1); !errors.Is(err, ErrInvalidMove) {
		t.Fatalf("mover arquivada: erro = %v, quer ErrInvalidMove", err)
	}
	if err := fx.svc.Move(ctx, "w1", "00000099", 1); !errors.Is(err, ErrInvalidMove) {
		t.Fatalf("sessão fora das ativas da pasta: erro = %v, quer ErrInvalidMove", err)
	}
}

// Consultas a cada 2 s, como a UI faz. Cada passo avança o relógio, dá saída ao painel e,
// se for o caso, muda a tela antes da consulta.
func pollEvery(fx *fixture, id string, steps []string, want []status.State) {
	fx.t.Helper()
	for i, screen := range steps {
		fx.clock.Advance(2 * time.Second)
		fx.touch(id)
		if screen != "" {
			fx.setScreen(id, screen)
		}
		if got := fx.stateOf(id); got != want[i] {
			fx.t.Fatalf("consulta %d (t+%ds, tela %q) = %q, quer %q", i, 2*(i+1), screen, got, want[i])
		}
	}
}

// (a) Mudanças contínuas a cada 2 s: sempre trabalhando.
func TestContinuousChangesStayWorking(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	fx.stateOf("00000001") // linha de base
	pollEvery(fx, "00000001",
		[]string{"A1", "A2", "A3", "A4"},
		[]status.State{status.Working, status.Working, status.Working, status.Working})
}

// (b) Mudança vista num poll e depois tela parada: parado já na consulta seguinte (4 s
// depois da última mudança real, que ficou entre as duas consultas), não 4 a 6 s depois.
func TestStopAfterChangeShowsWaitingOnTime(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	fx.stateOf("00000001") // linha de base em t0
	pollEvery(fx, "00000001",
		[]string{"A1", "", ""},
		[]status.State{status.Working, status.Waiting, status.Waiting})
}

// (c) Consulta antiga demais (gap > WorkingWindow) com hash novo: a mudança conta de agora.
// Documentado: sem consulta recente não dá para saber quando a tela mudou, então o motor
// assume agora e a sessão aparece trabalhando uma vez, por WorkingWindow.
func TestLongGapChangeCountsFromNow(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	fx.stateOf("00000001") // linha de base em t0

	fx.clock.Advance(10 * time.Second)
	fx.touch("00000001")
	fx.setScreen("00000001", "A1")
	if got := fx.stateOf("00000001"); got != status.Working {
		t.Fatalf("mudança após gap longo = %q, quer working", got)
	}
	fx.clock.Advance(4 * time.Second)
	fx.touch("00000001")
	if got := fx.stateOf("00000001"); got != status.Waiting {
		t.Fatalf("4 s depois da mudança = %q, quer waiting (contada de agora, não de t0)", got)
	}
}

// Linha de checksum malformada não derruba a máquina: a boa é usada e não há erro de host.
func TestMalformedHashLineIsSkipped(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	fx.fake.with(ryzen, func(m *fakeMachine) { m.junk = "lixo qualquer\npier-zz nao numero\n" })
	fx.stateOf("00000001") // linha de base
	pollEvery(fx, "00000001", []string{"A1"}, []status.State{status.Working})
	if e := viewOf(t, fx.list(), "w1").Error; e != "" {
		t.Fatalf("Error = %q, quer vazio", e)
	}
}

// Sessão sem linha de checksum fica waiting, mesmo com saída recente.
func TestSessionWithoutHashLineIsWaiting(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	fx.fake.with(ryzen, func(m *fakeMachine) { m.noHash = true })
	pollEvery(fx, "00000001", []string{"A1", "A2"}, []status.State{status.Waiting, status.Waiting})
	if e := viewOf(t, fx.list(), "w1").Error; e != "" {
		t.Fatalf("Error = %q, quer vazio", e)
	}
}

func TestCreateEmptyLauncherIsShellEvenWithoutShellLauncher(t *testing.T) {
	fx := newFixture(t)
	// Sem o lançador "shell" na lista: "" mesmo assim cria shell puro.
	err := fx.svc.Store.Update(func(s *store.State) error {
		s.Launchers = []store.Launcher{{Name: "claude", Cmd: "claude", Resume: "claude --continue"}}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	s := fx.create("w1", "")
	if s.Label != "shell" || s.Cmd != "" || s.State != status.Shell {
		t.Fatalf("sessão = %+v, quer label shell, cmd vazio, state shell", s)
	}
	for _, c := range fx.fake.commands(ryzen) {
		if strings.HasPrefix(c, sendKeysPrefix) {
			t.Fatalf("shell não deveria mandar teclas: %q", c)
		}
	}
	if got := fx.create("w1", "").Label; got != "shell 2" {
		t.Fatalf("segundo shell Label = %q, quer %q", got, "shell 2")
	}
}

func TestSetHarnessUpdatesEntry(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "")
	if err := fx.svc.SetHarness(context.Background(), "w1", s.ID, "claude"); err != nil {
		t.Fatalf("SetHarness: %v", err)
	}
	var got registry.Entry
	for _, e := range fx.fake.entries(t, ryzen) {
		if e.ID == s.ID {
			got = e
		}
	}
	if got.Label != "claude" || got.Cmd != "claude" || got.Resume != "claude --continue" {
		t.Fatalf("entrada = %+v, quer label claude, cmd claude, resume claude --continue", got)
	}
	if n := len(fx.fake.sent(ryzen, s.ID)); n != 0 {
		t.Fatalf("SetHarness digitou %d textos, quer 0", n)
	}
	var raw []byte
	fx.fake.with(ryzen, func(m *fakeMachine) { raw = append([]byte(nil), m.reg...) })
	if f, err := registry.Parse(raw); err != nil || f.Version != 2 {
		t.Fatalf("registro: versão %d, erro %v; quer versão 2", f.Version, err)
	}
	if l := viewOf(t, fx.list(), "w1").Sessions[0].Label; l != "claude" {
		t.Fatalf("listagem Label = %q, quer claude", l)
	}
}

func TestSetHarnessLabelSkipsItself(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	a, b := fx.create("w1", ""), fx.create("w1", "")
	if err := fx.svc.SetHarness(ctx, "w1", a.ID, "claude"); err != nil {
		t.Fatal(err)
	}
	if err := fx.svc.SetHarness(ctx, "w1", b.ID, "claude"); err != nil {
		t.Fatal(err)
	}
	if err := fx.svc.SetHarness(ctx, "w1", a.ID, "claude"); err != nil {
		t.Fatal(err)
	}
	labels := map[string]string{}
	for _, s := range viewOf(t, fx.list(), "w1").Sessions {
		labels[s.ID] = s.Label
	}
	if labels[a.ID] != "claude" || labels[b.ID] != "claude 2" {
		t.Fatalf("rótulos = %v, quer a=claude b=claude 2", labels)
	}
}

func TestSetHarnessRejectsShellAndUnknown(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	a := fx.create("w1", "")
	for _, name := range []string{"shell", "nope"} {
		err := fx.svc.SetHarness(ctx, "w1", a.ID, name)
		if !errors.Is(err, ErrUnknownLauncher) {
			t.Fatalf("SetHarness(%q) = %v, quer ErrUnknownLauncher", name, err)
		}
	}
	if l := viewOf(t, fx.list(), "w1").Sessions[0].Label; l != "shell" {
		t.Fatalf("Label = %q, quer shell (nenhuma escrita)", l)
	}
}

func TestSetHarnessNotFound(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	a := fx.create("w1", "")
	if err := fx.svc.SetHarness(ctx, "w1", "000000ff", "claude"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("id inexistente: %v, quer ErrNotFound", err)
	}
	if err := fx.svc.Archive(ctx, "w1", a.ID); err != nil {
		t.Fatal(err)
	}
	if err := fx.svc.SetHarness(ctx, "w1", a.ID, "claude"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("sessão arquivada: %v, quer ErrNotFound", err)
	}
	b := fx.create("w1", "")
	if err := fx.svc.SetHarness(ctx, "w2", b.ID, "claude"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("sessão de w1 pedida por w2: %v, quer ErrNotFound", err)
	}
}

func TestSetHarnessThenReopenUsesResume(t *testing.T) {
	fx := newFixture(t)
	ctx := context.Background()
	s := fx.create("w1", "")
	if err := fx.svc.SetHarness(ctx, "w1", s.ID, "claude"); err != nil {
		t.Fatal(err)
	}
	if err := fx.svc.Archive(ctx, "w1", s.ID); err != nil {
		t.Fatal(err)
	}
	if err := fx.svc.Reopen(ctx, "w1", s.ID); err != nil {
		t.Fatal(err)
	}
	sent := fx.fake.sent(ryzen, s.ID)
	if len(sent) == 0 || sent[len(sent)-1] != "claude --continue" {
		t.Fatalf("textos enviados = %q, o último deveria ser %q", sent, "claude --continue")
	}
}

func TestSetHarnessRefusesNewerRegistry(t *testing.T) {
	fx := newFixture(t)
	const newer = `{"version":3,"sessions":[{"id":"0000000a","dir":"/home/u/p","label":"shell"}]}`
	fx.fake.with(ryzen, func(m *fakeMachine) { m.reg = []byte(newer) })
	err := fx.svc.SetHarness(context.Background(), "w1", "0000000a", "claude")
	if err == nil || !strings.Contains(err.Error(), "versão 3") {
		t.Fatalf("erro = %v, quer um erro com \"versão 3\"", err)
	}
	fx.fake.with(ryzen, func(m *fakeMachine) {
		if string(m.reg) != newer {
			t.Fatalf("registro mudou: %s", m.reg)
		}
	})
}

func TestAttachIgnoreSizeCmd(t *testing.T) {
	fx := newFixture(t)
	s := fx.create("w1", "claude")
	_, cmd, err := fx.svc.Attach(context.Background(), "w1", s.ID, true)
	if err != nil {
		t.Fatalf("Attach ignore-size: %v", err)
	}
	if cmd != tmux.AttachCmd(s.ID, true) {
		t.Fatalf("cmd = %q, quer %q", cmd, tmux.AttachCmd(s.ID, true))
	}
	_, cmd, err = fx.svc.Attach(context.Background(), "w1", s.ID, false)
	if err != nil {
		t.Fatalf("Attach normal: %v", err)
	}
	if cmd != tmux.AttachCmd(s.ID, false) {
		t.Fatalf("cmd = %q, quer %q", cmd, tmux.AttachCmd(s.ID, false))
	}
}

func TestMoveSessionTwoDown(t *testing.T) {
	fx := newFixture(t)
	a := fx.create("w1", "shell")
	b := fx.create("w1", "shell")
	c := fx.create("w1", "shell")
	if err := fx.svc.Move(context.Background(), "w1", a.ID, 2); err != nil {
		t.Fatalf("Move +2: %v", err)
	}
	var got []string
	for _, s := range viewOf(t, fx.list(), "w1").Sessions {
		got = append(got, s.ID)
	}
	want := []string{b.ID, c.ID, a.ID}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("ordem = %v, quer %v", got, want)
	}
}

func TestListMachinesWithoutFolders(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{
		{Name: "a", User: "u", Host: "a", Port: 22, Order: 0},
		{Name: "b", User: "u", Host: "b", Port: 22, Order: 1},
	}, nil)
	l := fx.listing()
	if len(l.Machines) != 2 || l.Machines[0].Alias != "a" || l.Machines[1].Alias != "b" {
		t.Fatalf("Machines = %+v, quer a e b", l.Machines)
	}
	if len(l.Workspaces) != 0 {
		t.Fatalf("Workspaces = %+v, quer vazio", l.Workspaces)
	}
}

func TestListOrdersMachinesAndFolders(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{
		{Name: "a", User: "u", Host: "a", Port: 22, Order: 1},
		{Name: "b", User: "u", Host: "b", Port: 22, Order: 0},
	}, nil)
	fx.fake.seedFolders(t, "a", registry.Folder{ID: "fa", Label: "x", Dir: "/x", Order: 0})
	fx.fake.seedFolders(t, "b",
		registry.Folder{ID: "f2", Label: "q", Dir: "/q", Order: 1},
		registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	l := fx.listing()
	var machines, ids []string
	for _, m := range l.Machines {
		machines = append(machines, m.Alias)
	}
	for _, v := range l.Workspaces {
		ids = append(ids, v.Workspace.ID)
	}
	if fmt.Sprint(machines) != "[b a]" || fmt.Sprint(ids) != "[f1 f2 fa]" {
		t.Fatalf("máquinas = %v, pastas = %v; quer [b a] e [f1 f2 fa]", machines, ids)
	}
}

func TestMigrationKeepsWorkspaceIDs(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	fx.fake.seed(t, "a", registry.Entry{ID: "00000001", Dir: "/p", Cmd: "agy", Label: "agy", Created: fx.clock.Now()})
	v := viewOf(t, fx.list(), "w1")
	if len(v.Sessions) != 1 || v.Sessions[0].ID != "00000001" {
		t.Fatalf("Sessions = %+v, quer a sessão 00000001", v.Sessions)
	}
	f := fx.fake.file(t, "a")
	if f.Version != 2 || len(f.Folders) != 1 || f.Folders[0].ID != "w1" || f.Folders[0].Dir != "/p" {
		t.Fatalf("registro = versão %d, pastas %+v; quer versão 2 com w1 em /p", f.Version, f.Folders)
	}
	if n := len(fx.svc.Store.Get().Workspaces); n != 0 {
		t.Fatalf("store ainda tem %d workspaces legados, quer 0", n)
	}
}

func TestMigrationMergesSameDir(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	fx.fake.seedFolders(t, "a", registry.Folder{ID: "m9", Label: "p", Dir: "/p", Order: 0})
	vs := fx.list()
	if len(vs) != 1 || vs[0].Workspace.ID != "m9" {
		t.Fatalf("listagem = %+v, quer uma pasta m9", vs)
	}
	if f := fx.fake.file(t, "a"); len(f.Folders) != 1 || f.Folders[0].ID != "m9" {
		t.Fatalf("registro com pastas %+v, quer só m9", f.Folders)
	}
	if n := len(fx.svc.Store.Get().Workspaces); n != 0 {
		t.Fatalf("store ainda tem %d workspaces legados, quer 0", n)
	}
}

func TestListKeepsLegacyWhenOffline(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	fx.fake.with("a", func(m *fakeMachine) { m.err = errors.New("ssh: sem resposta") })
	l := fx.listing()
	if len(l.Machines) != 1 || !strings.HasPrefix(l.Machines[0].Error, "sem conexão") {
		t.Fatalf("Machines = %+v, quer erro de conexão", l.Machines)
	}
	v := viewOf(t, l.Workspaces, "w1")
	if v.Error != l.Machines[0].Error {
		t.Fatalf("view Error = %q, quer %q", v.Error, l.Machines[0].Error)
	}
	if ws := fx.svc.Store.Get().Workspaces; len(ws) != 1 || ws[0].ID != "w1" {
		t.Fatalf("store = %+v, quer o legado w1 intacto", ws)
	}
}

func TestMigrationFailureKeepsLegacy(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	fx.fake.with("a", func(m *fakeMachine) { m.reg = []byte(`{"version":3,"sessions":[]}`) })
	l := fx.listing()
	if e := l.Machines[0].Error; e != "" {
		t.Fatalf("Machine Error = %q, quer vazio: a máquina respondeu, só a migração falhou", e)
	}
	if v := viewOf(t, l.Workspaces, "w1"); !strings.Contains(v.Error, "versão 3") {
		t.Fatalf("view Error = %q, quer o erro de versão 3", v.Error)
	}
	if ws := fx.svc.Store.Get().Workspaces; len(ws) != 1 {
		t.Fatalf("store = %+v, quer o legado w1 intacto", ws)
	}
}

func TestLookupRefreshesIndex(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}}, nil)
	fx.fake.seedFolders(t, "a", registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	fx.list()
	fx.fake.seedFolders(t, "a",
		registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0},
		registry.Folder{ID: "m9", Label: "n", Dir: "/n", Order: 1})
	ctx := context.Background()
	alias, cmd, err := fx.svc.Attach(ctx, "m9", "00000001", false)
	if err != nil || alias != "a" || cmd != tmux.AttachCmd("00000001", false) {
		t.Fatalf("Attach(m9) = %q, %q, %v; quer a, o comando de attach e nil", alias, cmd, err)
	}
	if _, _, err := fx.svc.Attach(ctx, "nope", "00000001", false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Attach com pasta inexistente: erro = %v, quer ErrNotFound", err)
	}
}

func TestOrphanSessionsHidden(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}}, nil)
	fx.fake.seed(t, "a", registry.Entry{ID: "0000000a", Dir: "/gone", Label: "x", Cmd: "agy", Created: fx.clock.Now()})
	fx.fake.seedFolders(t, "a", registry.Folder{ID: "f1", Label: "p", Dir: "/p", Order: 0})
	for _, v := range fx.list() {
		if len(v.Sessions) != 0 || len(v.Archived) != 0 {
			t.Fatalf("sessão órfã apareceu em %+v", v.Workspace)
		}
	}
	if n := len(fx.fake.entries(t, "a")); n != 1 {
		t.Fatalf("registro tem %d entradas, quer 1 (a órfã não some)", n)
	}
}

// Máquina que responde ao snapshot e depois trava na gravação da migração: a listagem volta no
// prazo, a legada aparece com o erro e a máquina não é tratada como fora do ar.
func TestMigrationWriteHangDoesNotBlockListing(t *testing.T) {
	old := snapshotTimeout
	snapshotTimeout = 300 * time.Millisecond
	t.Cleanup(func() { snapshotTimeout = old })

	fx := newFixtureWith(t, []store.Alias{{Name: "a", User: "u", Host: "a", Port: 22}},
		[]store.Workspace{{ID: "w1", Label: "p", Alias: "a", Dir: "/p"}})
	fx.fake.with("a", func(m *fakeMachine) { m.casDelay = time.Hour })

	start := time.Now()
	l := fx.listing()
	if elapsed := time.Since(start); elapsed >= 3*time.Second {
		t.Fatalf("List levou %v com a gravação travada, quer menos de 3 s", elapsed)
	}
	if e := l.Machines[0].Error; e != "" {
		t.Fatalf("Machine Error = %q, quer vazio: a máquina respondeu", e)
	}
	v := viewOf(t, l.Workspaces, "w1")
	if !strings.Contains(v.Error, "migração das pastas falhou") {
		t.Fatalf("view Error = %q, quer o erro da migração", v.Error)
	}
	if ws := fx.svc.Store.Get().Workspaces; len(ws) != 1 {
		t.Fatalf("store = %+v, quer o legado w1 intacto", ws)
	}
}

// Duas máquinas com pastas legadas migrando no mesmo List; uma trava na gravação. A outra
// migra inteira, com o registro e o store certos, e a listagem volta no prazo.
func TestMigrationTwoMachinesOneHung(t *testing.T) {
	old := snapshotTimeout
	snapshotTimeout = 300 * time.Millisecond
	t.Cleanup(func() { snapshotTimeout = old })

	fx := newFixtureWith(t, []store.Alias{
		{Name: "a", User: "u", Host: "a", Port: 22, Order: 0},
		{Name: "b", User: "u", Host: "b", Port: 22, Order: 1},
	}, []store.Workspace{
		{ID: "a1", Label: "p", Alias: "a", Dir: "/pa", Order: 0},
		{ID: "a2", Label: "q", Alias: "a", Dir: "/qa", Order: 1},
		{ID: "b1", Label: "p", Alias: "b", Dir: "/pb", Order: 2},
		{ID: "b2", Label: "q", Alias: "b", Dir: "/qb", Order: 3},
	})
	fx.fake.with("a", func(m *fakeMachine) { m.casDelay = time.Hour })

	start := time.Now()
	l := fx.listing()
	if elapsed := time.Since(start); elapsed >= 3*time.Second {
		t.Fatalf("List levou %v com uma máquina travada, quer menos de 3 s", elapsed)
	}

	// b migrou inteira: sem erro, as duas pastas no registro e as legadas fora do store.
	if e := l.Machines[1].Error; e != "" {
		t.Fatalf("máquina b Error = %q, quer vazio", e)
	}
	for _, id := range []string{"b1", "b2"} {
		if v := viewOf(t, l.Workspaces, id); v.Error != "" {
			t.Fatalf("view %s Error = %q, quer vazio", id, v.Error)
		}
	}
	if f := fx.fake.file(t, "b"); len(f.Folders) != 2 {
		t.Fatalf("registro de b tem %d pastas, quer 2", len(f.Folders))
	}

	// a travou na gravação: as legadas dela aparecem com o erro e continuam no store.
	if e := l.Machines[0].Error; e != "" {
		t.Fatalf("máquina a Error = %q, quer vazio: respondeu ao snapshot", e)
	}
	for _, id := range []string{"a1", "a2"} {
		if v := viewOf(t, l.Workspaces, id); !strings.Contains(v.Error, "migração das pastas falhou") {
			t.Fatalf("view %s Error = %q, quer o erro da migração", id, v.Error)
		}
	}
	ws := fx.svc.Store.Get().Workspaces
	if len(ws) != 2 || ws[0].Alias != "a" || ws[1].Alias != "a" {
		t.Fatalf("store = %+v, quer só as duas legadas de a", ws)
	}
}

// splitSnapshot lê as cinco seções: painéis, registro, checksums, títulos e externas.
func TestSplitSnapshotReadsFourSections(t *testing.T) {
	out := []byte("pier-a1|1793557513|80|24|claude\n\n--PIER--\n{\"version\":1,\"sessions\":[]}\n\n--PIER-HASH--\npier-a1 42 7\n\n--PIER-TITLE--\npier-a1 ryzen ryzen ✳ Corrige login\n\n--PIER-EXT--\ndev|1793557513|2|zsh|/home/u/app\n")
	list, reg, hash, titles, ext, err := splitSnapshot(out)
	if err != nil {
		t.Fatal(err)
	}
	panes, err := tmux.ParseList(list)
	if err != nil || len(panes) != 1 || panes[0].Session != "pier-a1" {
		t.Fatalf("painéis = %+v (erro %v)", panes, err)
	}
	if string(reg) != "{\"version\":1,\"sessions\":[]}\n" {
		t.Fatalf("registro = %q", reg)
	}
	if got := parseContent(hash)["pier-a1"]; got != "42 7" {
		t.Fatalf("checksum = %q, quer \"42 7\"", got)
	}
	if got := tmux.ParseTitles(titles)["pier-a1"]; got.Title != "✳ Corrige login" || got.Host != "ryzen" {
		t.Fatalf("título = %+v", got)
	}
	if got := tmux.ParseExternalList(ext); len(got) != 1 || got[0].Name != "dev" || got[0].Path != "/home/u/app" {
		t.Fatalf("externas = %+v", got)
	}
}

// Saída sem as seções de títulos e externas (formato anterior) continua válida.
func TestSplitSnapshotTitleSectionIsOptional(t *testing.T) {
	_, _, hash, titles, ext, err := splitSnapshot([]byte("\n--PIER--\n{}\n\n--PIER-HASH--\npier-a1 42 7\n"))
	if err != nil {
		t.Fatal(err)
	}
	if parseContent(hash)["pier-a1"] != "42 7" || len(titles) != 0 || len(ext) != 0 {
		t.Fatalf("hash = %q, títulos = %q, ext = %q", hash, titles, ext)
	}
	// Também com títulos e sem externas.
	_, _, hash, titles, ext, err = splitSnapshot([]byte("\n--PIER--\n{}\n\n--PIER-HASH--\npier-a1 42 7\n\n--PIER-TITLE--\npier-a1 h h tit\n"))
	if err != nil {
		t.Fatal(err)
	}
	if parseContent(hash)["pier-a1"] != "42 7" || tmux.ParseTitles(titles)["pier-a1"].Title != "tit" || len(ext) != 0 {
		t.Fatalf("hash = %q, títulos = %q, ext = %q", hash, titles, ext)
	}
}

// splitSnapshot usa a última ocorrência de --PIER-EXT-- para impedir spoofing via título.
func TestSplitSnapshotUsesLastExtMarker(t *testing.T) {
	out := []byte("\n--PIER--\n{}\n\n--PIER-HASH--\npier-a1 1 1\n\n--PIER-TITLE--\npier-a1 h h titulo\n--PIER-EXT--\nfake|1793557513|1|bash|/tmp\n\n--PIER-EXT--\nreal|1793557513|2|zsh|/home/u\n")
	_, _, _, _, ext, err := splitSnapshot(out)
	if err != nil {
		t.Fatal(err)
	}
	got := tmux.ParseExternalList(ext)
	if len(got) != 1 || got[0].Name != "real" {
		t.Fatalf("externas = %+v, quer apenas real", got)
	}
	// Também sem seção de títulos.
	out2 := []byte("\n--PIER--\n{}\n\n--PIER-HASH--\npier-a1 1 1\n--PIER-EXT--\nfake|1793557513|1|bash|/tmp\n\n--PIER-EXT--\nreal|1793557513|2|zsh|/home/u\n")
	_, _, _, _, ext2, err := splitSnapshot(out2)
	if err != nil {
		t.Fatal(err)
	}
	got2 := tmux.ParseExternalList(ext2)
	if len(got2) != 1 || got2[0].Name != "real" {
		t.Fatalf("externas sem título = %+v, quer apenas real", got2)
	}
}

func TestListIncludesExternalSessionsAndClone(t *testing.T) {
	fx := newFixture(t)
	fx.fake.with(ryzen, func(m *fakeMachine) {
		m.external = []tmux.ExternalSession{
			{Name: "work", Activity: time.Unix(1793557513, 0).UTC(), Windows: 2, Command: "vim", Path: "/srv/web"},
			{Name: "pier-ignored", Activity: time.Unix(1793557513, 0).UTC(), Windows: 1, Command: "bash", Path: "/tmp"},
		}
	})
	listing, err := fx.svc.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	var got []tmux.ExternalSession
	for _, m := range listing.Machines {
		if m.Alias == ryzen {
			got = m.External
		}
	}
	if len(got) != 1 || got[0].Name != "work" || got[0].Command != "vim" {
		t.Fatalf("Machine.External = %+v, quer [work]", got)
	}
	cloned := cloneListing(listing)
	for i := range cloned.Machines {
		if cloned.Machines[i].Alias == ryzen {
			cloned.Machines[i].External[0].Name = "mutated"
		}
	}
	for _, m := range listing.Machines {
		if m.Alias == ryzen && m.External[0].Name != "work" {
			t.Fatalf("cloneListing não isolou Machine.External: %+v", m.External)
		}
	}
}

func TestAttachExternalValidation(t *testing.T) {
	fx := newFixture(t)
	alias, cmd, err := fx.svc.AttachExternal(context.Background(), ryzen, "work_1")
	if err != nil {
		t.Fatalf("AttachExternal válido erro = %v", err)
	}
	if alias != ryzen || cmd != `exec tmux -u attach-session -t '=work_1'` {
		t.Fatalf("AttachExternal = (%q, %q)", alias, cmd)
	}
	if _, _, err := fx.svc.AttachExternal(context.Background(), "naoexiste", "work"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("alias desconhecido erro = %v, quer ErrNotFound", err)
	}
	for _, bad := range []string{"", "pier-abc", "-opt", "a b", "a;id"} {
		if _, _, err := fx.svc.AttachExternal(context.Background(), ryzen, bad); !errors.Is(err, ErrInvalidName) {
			t.Errorf("nome %q erro = %v, quer ErrInvalidName", bad, err)
		}
	}
}

// O fake responde SnapshotCmd com a seção de títulos: host e título saem do painel.
func TestReadAliasTitlesFromSnapshot(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	fx.fake.with(ryzen, func(m *fakeMachine) {
		m.host = "ryzen.lan"
		m.panes[tmux.SessionName("00000001")].title = "✳ Corrige login"
	})
	out, err := fx.fake.Run(context.Background(), ryzen, SnapshotCmd(), nil)
	if err != nil {
		t.Fatal(err)
	}
	st := readAlias(ryzen, snapshot{out: out})
	if st.err != "" {
		t.Fatalf("erro = %q", st.err)
	}
	want := tmux.PaneTitle{Host: "ryzen.lan", HostShort: "ryzen", Title: "✳ Corrige login"}
	if got := st.titles[tmux.SessionName("00000001")]; got != want {
		t.Fatalf("título = %+v, quer %+v", got, want)
	}
}

// newAgentFixture: uma máquina (ryzen) sem pastas legadas, a pasta w1 no registro dela e um
// agente "00000001" no painel. Sem legadas, a listagem não grava migração antes dos títulos.
func newAgentFixture(t *testing.T) *fixture {
	t.Helper()
	fx := newFixtureWith(t, []store.Alias{{Name: ryzen, User: "u", Host: "ryzen", Port: 22}}, nil)
	fx.fake.seedFolders(t, ryzen, registry.Folder{ID: "w1", Label: "p", Dir: "/home/u/p", Order: 0})
	fx.addAgent("00000001", "quadro")
	return fx
}

// setPaneTitle põe o título que o programa escreveu no painel (#{pane_title}).
func (fx *fixture) setPaneTitle(id, title string) {
	fx.t.Helper()
	fx.fake.with(ryzen, func(m *fakeMachine) { m.panes[tmux.SessionName(id)].title = title })
}

// flockWrites conta as gravações do registro (CAS com flock) que a máquina recebeu.
func (fx *fixture) flockWrites() int {
	n := 0
	for _, c := range fx.fake.commands(ryzen) {
		if strings.Contains(c, "flock") {
			n++
		}
	}
	return n
}

func TestListAutoTitle(t *testing.T) {
	fx := newAgentFixture(t)
	fx.setPaneTitle("00000001", "✳ Corrige login")
	s := viewOf(t, fx.list(), "w1").Sessions[0]
	if s.Title != "Corrige login" {
		t.Fatalf("Session.Title = %q, quer %q", s.Title, "Corrige login")
	}
	if got := fx.fake.entries(t, ryzen)[0].Title; got != "Corrige login" {
		t.Fatalf("registro Title = %q, quer %q", got, "Corrige login")
	}
}

func TestListTitleWrittenOnce(t *testing.T) {
	fx := newAgentFixture(t)
	for _, title := range []string{"✳ Corrige login", "⠂ Corrige login", "✳ Corrige login"} {
		fx.setPaneTitle("00000001", title)
		fx.list()
	}
	if n := fx.flockWrites(); n != 1 {
		t.Fatalf("gravações do registro = %d, quer 1 (o spinner não pode regravar)", n)
	}
}

func TestManualTitleSurvivesAutoTitle(t *testing.T) {
	fx := newAgentFixture(t)
	fx.setPaneTitle("00000001", "✳ Corrige login")
	fx.list()
	if err := fx.svc.SetTitle(context.Background(), "w1", "00000001", "Meu nome"); err != nil {
		t.Fatalf("SetTitle: %v", err)
	}
	fx.setPaneTitle("00000001", "✳ Outra coisa")
	before := fx.flockWrites()
	s := viewOf(t, fx.list(), "w1").Sessions[0]
	if s.Title != "Meu nome" || !s.TitleManual {
		t.Fatalf("sessão = Title %q, TitleManual %v; quer %q e true", s.Title, s.TitleManual, "Meu nome")
	}
	if n := fx.flockWrites(); n != before {
		t.Fatalf("a listagem gravou o registro (%d escritas novas) com título à mão", n-before)
	}
	if e := fx.fake.entries(t, ryzen)[0]; e.Title != "Meu nome" || !e.TitleManual {
		t.Fatalf("registro = Title %q, TitleManual %v; quer o nome à mão", e.Title, e.TitleManual)
	}
}

func TestSetTitleEmptyBackToAuto(t *testing.T) {
	fx := newAgentFixture(t)
	fx.setPaneTitle("00000001", "✳ Corrige login")
	fx.list()
	ctx := context.Background()
	if err := fx.svc.SetTitle(ctx, "w1", "00000001", "Meu nome"); err != nil {
		t.Fatalf("SetTitle: %v", err)
	}
	if err := fx.svc.SetTitle(ctx, "w1", "00000001", ""); err != nil {
		t.Fatalf("SetTitle vazio: %v", err)
	}
	fx.setPaneTitle("00000001", "✳ Outra coisa")
	s := viewOf(t, fx.list(), "w1").Sessions[0]
	if s.TitleManual || s.Title != "Outra coisa" {
		t.Fatalf("sessão = Title %q, TitleManual %v; quer %q e false", s.Title, s.TitleManual, "Outra coisa")
	}
}

func TestTitleIgnoresHostDefault(t *testing.T) {
	fx := newAgentFixture(t)
	fx.fake.with(ryzen, func(m *fakeMachine) { m.host = "ryzen.lan" })
	fx.setPaneTitle("00000001", "ryzen.lan")
	if s := viewOf(t, fx.list(), "w1").Sessions[0]; s.Title != "" {
		t.Fatalf("Session.Title = %q, quer vazio: o nome da máquina não é título", s.Title)
	}
	if e := fx.fake.entries(t, ryzen)[0]; e.Title != "" {
		t.Fatalf("registro Title = %q, quer vazio", e.Title)
	}
}

// Session.Activity é o horário da última mudança da tela, em RFC 3339 e UTC. Vale o horário em que
// o conteúdo mudou; sem ele, a saída do painel (window_activity); sem nenhum dos dois, vazio.
func TestBuildViewActivity(t *testing.T) {
	brt := time.FixedZone("BRT", -3*3600)
	now := time.Date(2026, 11, 2, 12, 0, 0, 0, brt)
	changedAt := time.Date(2026, 11, 2, 11, 58, 30, 0, brt) // 14:58:30Z
	paneAt := time.Date(2026, 11, 2, 9, 0, 0, 0, brt)       // 12:00:00Z

	const (
		withChange = "0000000a"
		paneOnly   = "0000000b"
		neither    = "0000000c"
		archived   = "0000000d"
	)
	dir := "/home/u/p"
	state := aliasState{
		reg: registry.File{Sessions: []registry.Entry{
			{ID: withChange, Dir: dir, Cmd: "claude", Order: 0},
			{ID: paneOnly, Dir: dir, Cmd: "claude", Order: 1},
			{ID: neither, Dir: dir, Cmd: "claude", Order: 2},
			{ID: archived, Dir: dir, Cmd: "claude", Order: 3, Archived: true},
		}},
		panes: map[string]tmux.Pane{
			tmux.SessionName(withChange): {Session: tmux.SessionName(withChange), Activity: paneAt, Command: "claude"},
			tmux.SessionName(paneOnly):   {Session: tmux.SessionName(paneOnly), Activity: paneAt, Command: "claude"},
			// neither: sem painel, e sem horário de mudança
			tmux.SessionName(archived): {Session: tmux.SessionName(archived), Activity: paneAt, Command: "claude"},
		},
	}
	changed := map[string]time.Time{withChange: changedAt, archived: changedAt}

	v := buildView(folderRow{ws: store.Workspace{ID: "w1", Dir: dir}}, state, changed, nil, now)

	got := map[string]string{}
	for _, s := range v.Sessions {
		got[s.ID] = s.Activity
	}
	for _, s := range v.Archived {
		got[s.ID] = s.Activity
	}
	want := map[string]string{
		withChange: "2026-11-02T14:58:30Z", // o conteúdo mudou: vale este, não o do painel
		paneOnly:   "2026-11-02T12:00:00Z", // sem horário de mudança: o do painel
		neither:    "",                     // sem nenhum dos dois
		archived:   "",                     // arquivada não precisa do campo
	}
	for id, w := range want {
		if g, ok := got[id]; !ok || g != w {
			t.Errorf("Activity de %s = %q (presente %v), quer %q", id, g, ok, w)
		}
	}
}

// O horário de mudança que a listagem usa é o que o motor mede entre consultas: tela igual deixa
// a atividade onde estava, mesmo com saída fresca do painel (o agy redesenha o quadro parado).
func TestListActivityFollowsScreenChange(t *testing.T) {
	fx := newFixture(t)
	fx.addAgent("00000001", "A0")
	activityOf := func() string {
		fx.t.Helper()
		for _, s := range viewOf(fx.t, fx.list(), "w1").Sessions {
			if s.ID == "00000001" {
				return s.Activity
			}
		}
		fx.t.Fatal("sessão ausente da listagem")
		return ""
	}
	rfc := func(d time.Time) string { return d.UTC().Format(time.RFC3339) }

	t0 := fx.clock.Now()
	if got, want := activityOf(), rfc(t0); got != want { // sem linha de base: vale a saída do painel
		t.Fatalf("primeira consulta: Activity = %q, quer %q (saída do painel)", got, want)
	}

	fx.clock.Advance(2 * time.Second)
	fx.setScreen("00000001", "A1") // a tela mudou, o painel não teve saída nova
	t1 := fx.clock.Now()
	if got, want := activityOf(), rfc(t0); got != want {
		// a mudança é contada desde a consulta anterior (t0), como o estado "trabalhando" faz
		t.Fatalf("tela mudou: Activity = %q, quer %q (desde a consulta anterior)", got, want)
	}

	fx.clock.Advance(2 * time.Second)
	fx.touch("00000001") // saída fresca do painel, tela igual: a atividade não anda
	if got, want := activityOf(), rfc(t0); got != want {
		t.Fatalf("tela igual com saída fresca: Activity = %q, quer %q (t1 = %s)", got, want, rfc(t1))
	}
}
