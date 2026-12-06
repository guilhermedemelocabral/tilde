//go:build integration

package itest

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	pdirs "pier/internal/dirs"
	"pier/internal/tmux"
)

// TestListDirsReal lista pastas de verdade nos alvos: nomes com espaço, aspas e ponto,
// arquivo comum, caminho inexistente, ~ e uma pasta sem permissão para usuário comum.
func TestListDirsReal(t *testing.T) {
	pool, targets := setupPool(t)
	for i, tg := range targets {
		alias := fmt.Sprintf("t%d", i)
		t.Run(tg.HostPort(), func(t *testing.T) {
			base := "/tmp/pier it/dirs"
			t.Cleanup(func() { runCmd(t, pool, alias, "rm -rf -- "+tmux.Shq(base)) })
			runCmd(t, pool, alias, "mkdir -p -- "+tmux.Shq(base+"/a b")+" "+tmux.Shq(base+"/.hid")+" "+tmux.Shq(base+"/it's"))
			runCmd(t, pool, alias, ": > "+tmux.Shq(base+"/f.txt"))

			ctx, cancel := ctx30()
			defer cancel()

			l, err := pdirs.List(ctx, pool, alias, base)
			if err != nil {
				t.Fatalf("List %s: %v", base, err)
			}
			if l.Path != base {
				t.Errorf("Path = %q; quero %q", l.Path, base)
			}
			if l.Parent != "/tmp/pier it" {
				t.Errorf("Parent = %q; quero %q", l.Parent, "/tmp/pier it")
			}
			if want := []string{".hid", "a b", "it's"}; !slices.Equal(l.Dirs, want) {
				t.Errorf("Dirs = %q; quero %q", l.Dirs, want)
			}

			home, err := pdirs.List(ctx, pool, alias, "~")
			if err != nil {
				t.Errorf("List ~: %v", err)
			} else if !strings.HasPrefix(home.Path, "/") {
				t.Errorf("~: Path = %q; quero absoluto", home.Path)
			}

			if _, err := pdirs.List(ctx, pool, alias, base+"/f.txt"); !errors.Is(err, pdirs.ErrNotDir) {
				t.Errorf("arquivo: erro %v; quero ErrNotDir", err)
			}
			if _, err := pdirs.List(ctx, pool, alias, base+"/nada"); !errors.Is(err, pdirs.ErrNotFound) {
				t.Errorf("inexistente: erro %v; quero ErrNotFound", err)
			}
			if tg.User != "root" {
				if _, err := pdirs.List(ctx, pool, alias, "/root"); !errors.Is(err, pdirs.ErrDenied) {
					t.Errorf("/root como %s: erro %v; quero ErrDenied", tg.User, err)
				}
			}
		})
	}
}
