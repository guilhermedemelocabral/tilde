//go:build integration

package itest

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"pier/internal/hosts"
	"pier/internal/store"
	"pier/internal/tmux"
)

// TestPaneTitleReal confere o título do painel em máquinas reais: o que um programa põe com OSC 2
// aparece em ParseTitles, e uma sessão recém-criada sem título mostra o padrão do tmux (o host ou o
// host curto). Mata só as sessões pier-it* criadas.
func TestPaneTitleReal(t *testing.T) {
	pool, targets := setupPool(t)
	for i, tg := range targets {
		alias := fmt.Sprintf("t%d", i)
		t.Run(tg.HostPort(), func(t *testing.T) {
			paneTitleReal(t, pool, alias)
		})
	}
}

func paneTitleReal(t *testing.T, pool *hosts.Pool, alias string) {
	const dir = "/tmp/pier it/titulo"
	idOSC := "it" + store.NewID()
	idNew := "it" + store.NewID()
	t.Cleanup(func() { cleanup(t, pool, alias, idOSC) })
	t.Cleanup(func() { cleanup(t, pool, alias, idNew) })

	runCmd(t, pool, alias, "mkdir -p "+tmux.Shq(dir))
	runCmd(t, pool, alias, tmux.NewSessionCmd(idOSC, dir, 120, 40))
	// ESC ] 2 ; titulo ESC \ : o programa põe o título do painel.
	runCmd(t, pool, alias, tmux.SendTextCmd(idOSC, `printf '\033]2;titulo pier it\033\\'`))
	time.Sleep(1 * time.Second)

	var got tmux.PaneTitle
	deadline := time.Now().Add(5 * time.Second)
	for {
		got = tmux.ParseTitles(runCmd(t, pool, alias, tmux.TitlesCmd()))[tmux.SessionName(idOSC)]
		if got.Title == "titulo pier it" || time.Now().After(deadline) {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if got.Title != "titulo pier it" {
		t.Fatalf("título de %s = %q, quer \"titulo pier it\"", tmux.SessionName(idOSC), got.Title)
	}

	// Sessão nova, sem programa que mude o título: o padrão do tmux é o host ou o host curto.
	runCmd(t, pool, alias, tmux.NewSessionCmd(idNew, dir, 120, 40))
	fresh := tmux.ParseTitles(runCmd(t, pool, alias, tmux.TitlesCmd()))[tmux.SessionName(idNew)]
	t.Logf("padrão do tmux: host=%q host_short=%q pane_title=%q", fresh.Host, fresh.HostShort, fresh.Title)
	if fresh.Title != fresh.Host && fresh.Title != fresh.HostShort {
		t.Fatalf("título padrão = %q, quer igual a host %q ou host curto %q", fresh.Title, fresh.Host, fresh.HostShort)
	}
	if strings.TrimSpace(fresh.Host) == "" {
		t.Fatalf("host vazio na listagem de títulos: %+v", fresh)
	}
}
