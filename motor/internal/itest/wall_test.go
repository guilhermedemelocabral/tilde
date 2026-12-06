//go:build integration

package itest

import (
	"fmt"
	"testing"
	"time"

	"pier/internal/hosts"
	"pier/internal/store"
	"pier/internal/tmux"
)

// windowSize lê o tamanho da janela tmux da sessão id, como o tmux a vê agora.
func windowSize(t *testing.T, pool *hosts.Pool, alias, id string) (cols, rows int) {
	t.Helper()
	panes, err := tmux.ParseList(runCmd(t, pool, alias, tmux.ListCmd()))
	if err != nil {
		t.Fatalf("lista de sessões: %v", err)
	}
	for _, p := range panes {
		if p.Session == tmux.SessionName(id) {
			return p.Cols, p.Rows
		}
	}
	t.Fatalf("sessão %s fora da lista", tmux.SessionName(id))
	return 0, 0
}

// TestAttachIgnoreSize confere que um quadro anexado com ignore-size não muda o tamanho da
// janela, nem quando o quadro é redimensionado, nem depois que o cliente normal sai. O quadro
// abre no tamanho real da janela, como a tela fará a partir da lista de sessões. Mata só a
// sessão pier-it* criada.
func TestAttachIgnoreSize(t *testing.T) {
	pool, targets := setupPool(t)
	for i, tg := range targets {
		alias := fmt.Sprintf("t%d", i)
		t.Run(tg.HostPort(), func(t *testing.T) {
			ignoreSizeTile(t, pool, alias)
		})
	}
}

func ignoreSizeTile(t *testing.T, pool *hosts.Pool, alias string) {
	const cols, rows = 100, 30 // tamanho real da janela nesta sessão
	id := "it" + store.NewID()
	t.Cleanup(func() {
		ctx, cancel := ctx30()
		defer cancel()
		if _, err := pool.Run(ctx, alias, tmux.KillCmd(id), nil); err != nil && !tmux.IsNoSession(err) {
			t.Logf("limpeza: kill %s: %v", tmux.SessionName(id), err)
		}
	})
	runCmd(t, pool, alias, tmux.NewSessionCmd(id, "/tmp", cols, rows))

	// (1) Cliente normal (o celular) anexado no tamanho real: a janela fica 100x30.
	ctx, cancel := ctx30()
	normal, err := pool.Attach(ctx, alias, tmux.AttachCmd(id, false), cols, rows)
	cancel()
	if err != nil {
		t.Fatalf("Attach normal: %v", err)
	}
	normalClosed := false
	defer func() {
		if !normalClosed {
			normal.Close()
		}
	}()
	out := pumpOutput(normal)
	if _, err := normal.Write([]byte("stty size\n")); err != nil {
		t.Fatalf("escrita: %v", err)
	}
	waitFor(t, out, "30 100")
	time.Sleep(time.Second)
	if c, r := windowSize(t, pool, alias, id); c != cols || r != rows {
		t.Fatalf("(1) cliente normal 100x30: janela %dx%d, quer 100x30", c, r)
	}
	t.Logf("(1) cliente normal PTY 100x30: janela 100x30")

	// (2) Quadro ignore-size abre com o PTY no tamanho real: a janela continua 100x30.
	ctx, cancel = ctx30()
	tile, err := pool.Attach(ctx, alias, tmux.AttachCmd(id, true), cols, rows)
	cancel()
	if err != nil {
		t.Fatalf("Attach ignore-size: %v", err)
	}
	t.Cleanup(func() { tile.Close() })
	_ = pumpOutput(tile)
	time.Sleep(time.Second)
	if c, r := windowSize(t, pool, alias, id); c != cols || r != rows {
		t.Fatalf("(2) quadro abriu no tamanho real: janela %dx%d, quer 100x30", c, r)
	}
	t.Logf("(2) quadro ignore-size PTY 100x30 com normal anexado: janela 100x30")

	// (2b) Quadro reduzido para 60x20 com o cliente normal anexado: a janela continua 100x30.
	if err := tile.Resize(60, 20); err != nil {
		t.Fatalf("Resize do quadro para 60x20: %v", err)
	}
	time.Sleep(time.Second)
	if c, r := windowSize(t, pool, alias, id); c != cols || r != rows {
		t.Fatalf("(2b) quadro 60x20 com normal anexado mexeu na janela: %dx%d, quer 100x30", c, r)
	}
	t.Logf("(2b) quadro ignore-size PTY 60x20 com normal anexado: janela 100x30")

	// Volta o quadro ao tamanho real antes de o cliente normal sair.
	if err := tile.Resize(cols, rows); err != nil {
		t.Fatalf("Resize do quadro para 100x30: %v", err)
	}
	time.Sleep(time.Second)
	if c, r := windowSize(t, pool, alias, id); c != cols || r != rows {
		t.Fatalf("quadro voltou a 100x30 e a janela ficou %dx%d, quer 100x30", c, r)
	}

	// (3) Cliente normal sai: só o quadro, com o PTY no tamanho real, fica anexado. A janela
	// continua 100x30.
	normal.Close()
	normalClosed = true
	time.Sleep(time.Second)
	c, r := windowSize(t, pool, alias, id)
	t.Logf("(3) só quadro ignore-size PTY 100x30, normal saiu: janela %dx%d", c, r)
	if c != cols || r != rows {
		t.Fatalf("(3) só o quadro no tamanho real: janela %dx%d, quer 100x30", c, r)
	}
}
