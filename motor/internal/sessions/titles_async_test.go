package sessions

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"pier/internal/registry"
	"pier/internal/store"
	"pier/internal/tmux"
)

// Uma gravação de título que trava não atrasa a listagem: a resposta mostra o título novo, e a
// gravação acaba no prazo snapshotTimeout em segundo plano.
func TestHungTitleWriteDoesNotDelayList(t *testing.T) {
	old := snapshotTimeout
	snapshotTimeout = 300 * time.Millisecond
	t.Cleanup(func() { snapshotTimeout = old })

	fx := newAgentFixture(t)
	fx.setPaneTitle("00000001", "✳ Corrige login")
	fx.fake.with(ryzen, func(m *fakeMachine) { m.casDelay = time.Hour })

	start := time.Now()
	l, err := fx.svc.List(context.Background())
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if elapsed := time.Since(start); elapsed >= 2*time.Second {
		t.Fatalf("List levou %v com a gravação do título travada, quer menos de 2 s", elapsed)
	}
	if got := viewOf(t, l.Workspaces, "w1").Sessions[0].Title; got != "Corrige login" {
		t.Fatalf("Session.Title = %q, quer %q: a resposta mostra o título novo mesmo sem gravar", got, "Corrige login")
	}
	fx.svc.titleWG.Wait() // a gravação travada termina no prazo
	if n := fx.flockWrites(); n != 0 {
		t.Fatalf("gravações concluídas = %d, quer 0 (a gravação travada não conta)", n)
	}
}

// O nome da pasta da sessão (o último caminho e o rótulo da pasta) não vira título.
func TestTitleIgnoresFolderName(t *testing.T) {
	fx := newFixtureWith(t, []store.Alias{{Name: ryzen, User: "u", Host: "ryzen", Port: 22}}, nil)
	fx.fake.seedFolders(t, ryzen, registry.Folder{ID: "w1", Label: "loja", Dir: "/tmp/loja-bak", Order: 0})
	fx.fake.with(ryzen, func(m *fakeMachine) {
		m.panes[tmux.SessionName("00000001")] = &fakePane{activity: fx.clock.Now(), command: "agy", screen: "quadro"}
	})
	fx.fake.seed(t, ryzen, registry.Entry{ID: "00000001", Dir: "/tmp/loja-bak", Cmd: "agy", Label: "agy", Created: fx.clock.Now()})

	fx.setPaneTitle("00000001", "loja-bak")
	if s := viewOf(t, fx.list(), "w1").Sessions[0]; s.Title != "" {
		t.Fatalf("Session.Title = %q com o nome da pasta, quer vazio", s.Title)
	}
	fx.setPaneTitle("00000001", "loja")
	if s := viewOf(t, fx.list(), "w1").Sessions[0]; s.Title != "" {
		t.Fatalf("Session.Title = %q com o rótulo da pasta, quer vazio", s.Title)
	}
	if e := fx.fake.entries(t, ryzen)[0]; e.Title != "" {
		t.Fatalf("registro Title = %q, quer vazio", e.Title)
	}
}

// Outro motor põe um nome à mão entre a leitura do registro e a gravação automática: a gravação
// automática tem de recusar e o nome à mão fica.
func TestAutoTitleLosesToManualSetAfterSnapshot(t *testing.T) {
	fx := newAgentFixture(t)
	fx.setPaneTitle("00000001", "✳ Corrige login")
	fx.fake.with(ryzen, func(m *fakeMachine) {
		m.beforeCAS = func(m *fakeMachine) {
			f, err := registry.Parse(m.reg)
			if err != nil {
				panic(err)
			}
			f.Sessions[0].Title, f.Sessions[0].TitleManual = "Meu nome", true
			b, err := json.MarshalIndent(f, "", "  ")
			if err != nil {
				panic(err)
			}
			m.reg = b
		}
	})
	fx.list() // a leitura não tem nome à mão; a gravação automática sai com CAS antigo e é refeita

	e := fx.fake.entries(t, ryzen)[0]
	if e.Title != "Meu nome" || !e.TitleManual {
		t.Fatalf("registro = Title %q, TitleManual %v; quer o nome à mão e true", e.Title, e.TitleManual)
	}
}
