package sessions

import (
	"strings"
	"testing"

	"pier/internal/tmux"
)

func TestParseContent(t *testing.T) {
	got := parseContent([]byte("pier-a1 3123456 45\nlixo\npier-b2 0 0\nx pier-c3 1 2\nfish: erro\npier-it0f 9 9\npier-zz nao numero\n\n"))
	if len(got) != 3 || got["pier-a1"] != "3123456 45" || got["pier-b2"] != "0 0" || got["pier-it0f"] != "9 9" {
		t.Fatalf("parseContent = %v, quer pier-a1, pier-b2 e pier-it0f", got)
	}
	if got := parseContent(nil); len(got) != 0 {
		t.Fatalf("vazio: %v", got)
	}
}

// ContentCmd vai dentro de sh -c: o shell de login (fish, tcsh) só vê uma palavra entre aspas.
func TestContentCmd(t *testing.T) {
	script := `tmux -L pier list-sessions -F '#{session_name}' 2>/dev/null | while read s; do case "$s" in pier-*) printf '%s ' "$s"; tmux -L pier capture-pane -p -t "$s" </dev/null 2>/dev/null | cksum;; esac; done`
	if got, want := ContentCmd(), "sh -c "+tmux.Shq(script); got != want {
		t.Fatalf("ContentCmd =\n%s\nquer\n%s", got, want)
	}
	if !strings.HasPrefix(ContentCmd(), "sh -c '") {
		t.Fatalf("ContentCmd sem sh -c: %s", ContentCmd())
	}
}

// SnapshotHashes lê a saída completa de SnapshotCmd e devolve só os checksums.
func TestSnapshotHashesSplitsAllParts(t *testing.T) {
	out := []byte("pier-a1|1793557513|claude\n\n--PIER--\n{\"version\":1,\"sessions\":[]}\n\n--PIER-HASH--\npier-a1 42 7\n")
	got, err := SnapshotHashes(out)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got["pier-a1"] != "42 7" {
		t.Fatalf("SnapshotHashes = %v", got)
	}
	if _, err := SnapshotHashes([]byte("pier-a1|1|bash\n\n--PIER--\n")); err == nil {
		t.Fatal("saída sem --PIER-HASH-- deveria dar erro")
	}
}
