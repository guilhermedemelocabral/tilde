package dirs

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"

	"pier/internal/hosts"
	"pier/internal/tmux"
)

func TestScriptPathExpr(t *testing.T) {
	cases := []struct{ in, want string }{
		{"", `p="$HOME"` + "\n"},
		{"~", `p="$HOME"` + "\n"},
		{"~/a b", `p="$HOME"/'a b'` + "\n"},
		{"/srv/it's", `p='/srv/it'\''s'` + "\n"},
		{"/x/$(touch y)", `p='/x/$(touch y)'` + "\n"},
	}
	for _, c := range cases {
		s, err := script(c.in)
		if err != nil {
			t.Fatalf("script(%q): %v", c.in, err)
		}
		if !strings.HasPrefix(s, c.want) {
			t.Errorf("script(%q) começa com %q; quero %q", c.in, s[:min(len(s), len(c.want)+10)], c.want)
		}
	}

	bad := []string{"rel/x", "~root", "/a\x00b", "/" + strings.Repeat("a", 4096)}
	for _, p := range bad {
		if _, err := script(p); !errors.Is(err, ErrBadPath) {
			t.Errorf("script(%q): erro %v; quero ErrBadPath", p, err)
		}
	}
}

func TestListCmdWrapsInSh(t *testing.T) {
	cmd, err := ListCmd("/srv")
	if err != nil {
		t.Fatal(err)
	}
	s, err := script("/srv")
	if err != nil {
		t.Fatal(err)
	}
	if want := "sh -c " + tmux.Shq(s); cmd != want {
		t.Errorf("ListCmd = %q; quero %q", cmd, want)
	}
}

func TestParse(t *testing.T) {
	long := "/srv\x00"
	for i := 0; i <= MaxEntries; i++ {
		long += fmt.Sprintf("d%04d\x00", i)
	}

	cases := []struct {
		name    string
		in      string
		want    Listing
		wantErr bool
	}{
		{
			name: "ordena sem diferenciar caixa e ocultos entram",
			in:   "/home/u\x00b\x00A\x00.hid\x00a\x00",
			want: Listing{Path: "/home/u", Parent: "/home", Dirs: []string{".hid", "A", "a", "b"}},
		},
		{
			name: "raiz não tem pai",
			in:   "/\x00etc\x00",
			want: Listing{Path: "/", Parent: "", Dirs: []string{"etc"}},
		},
		{
			name: "sem subpastas: Dirs não é nil",
			in:   "/srv/x\x00",
			want: Listing{Path: "/srv/x", Parent: "/srv", Dirs: []string{}},
		},
		{
			name: "corta em MaxEntries e marca Truncated",
			in:   long,
			want: Listing{Path: "/srv", Parent: "/", Truncated: true},
		},
		{name: "vazio é erro", in: "", wantErr: true},
		{name: "caminho relativo é erro", in: "relativo\x00", wantErr: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := Parse([]byte(c.in))
			if c.wantErr {
				if err == nil {
					t.Fatalf("Parse: sem erro; quero erro")
				}
				return
			}
			if err != nil {
				t.Fatalf("Parse: %v", err)
			}
			if got.Path != c.want.Path || got.Parent != c.want.Parent || got.Truncated != c.want.Truncated {
				t.Fatalf("Parse = %+v; quero %+v", got, c.want)
			}
			if got.Dirs == nil {
				t.Fatal("Dirs é nil; quero slice vazio")
			}
			if c.want.Dirs != nil {
				if strings.Join(got.Dirs, "|") != strings.Join(c.want.Dirs, "|") {
					t.Fatalf("Dirs = %q; quero %q", got.Dirs, c.want.Dirs)
				}
			}
			if c.want.Truncated && len(got.Dirs) != MaxEntries {
				t.Fatalf("len(Dirs) = %d; quero %d", len(got.Dirs), MaxEntries)
			}
		})
	}
}

// fakeRunner grava a última chamada e devolve out/err fixos.
type fakeRunner struct {
	out   []byte
	err   error
	alias string
	cmd   string
	calls int
}

func (f *fakeRunner) Run(_ context.Context, alias, cmd string, _ []byte) ([]byte, error) {
	f.calls++
	f.alias = alias
	f.cmd = cmd
	return f.out, f.err
}

func TestListMapsExitCodes(t *testing.T) {
	codes := []struct {
		code int
		want error
	}{
		{10, ErrNotFound},
		{11, ErrNotDir},
		{12, ErrDenied},
	}
	for _, c := range codes {
		f := &fakeRunner{err: &hosts.ExitError{Code: c.code}}
		_, err := List(context.Background(), f, "ryzen", "/srv")
		if !errors.Is(err, c.want) {
			t.Errorf("código %d: erro %v; quero %v", c.code, err, c.want)
		}
	}

	f := &fakeRunner{err: &hosts.ExitError{Code: 1}}
	_, err := List(context.Background(), f, "ryzen", "/srv")
	var ee *hosts.ExitError
	if !errors.As(err, &ee) || ee.Code != 1 {
		t.Errorf("código 1: erro %v; quero *hosts.ExitError com código 1", err)
	}
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrNotDir) || errors.Is(err, ErrDenied) {
		t.Errorf("código 1 não deveria mapear para erro de caminho: %v", err)
	}

	sshErr := errors.New("ssh: x")
	f = &fakeRunner{err: sshErr}
	if _, err := List(context.Background(), f, "ryzen", "/srv"); err != sshErr {
		t.Errorf("erro de transporte: %v; quero o mesmo erro devolvido", err)
	}
}

func TestListOK(t *testing.T) {
	f := &fakeRunner{out: []byte("/srv\x00a\x00")}
	got, err := List(context.Background(), f, "ryzen", "/srv")
	if err != nil {
		t.Fatal(err)
	}
	want := Listing{Path: "/srv", Parent: "/", Dirs: []string{"a"}}
	if got.Path != want.Path || got.Parent != want.Parent || strings.Join(got.Dirs, "|") != "a" {
		t.Fatalf("List = %+v; quero %+v", got, want)
	}
	if f.alias != "ryzen" {
		t.Errorf("alias = %q; quero ryzen", f.alias)
	}
	cmd, _ := ListCmd("/srv")
	if f.cmd != cmd {
		t.Errorf("cmd = %q; quero %q", f.cmd, cmd)
	}
}

func TestListBadPathNoCall(t *testing.T) {
	f := &fakeRunner{}
	if _, err := List(context.Background(), f, "ryzen", "rel"); !errors.Is(err, ErrBadPath) {
		t.Fatalf("erro %v; quero ErrBadPath", err)
	}
	if f.calls != 0 {
		t.Fatalf("calls = %d; quero 0", f.calls)
	}
}

// TestScriptInLocalSh roda o comando de verdade num sh local e prova as aspas.
func TestScriptInLocalSh(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("sh não está no PATH")
	}

	home := t.TempDir()
	names := []string{"a b", "it's", "$(touch pwned)", ".hid", "..x", "-x", "ç"}
	for _, n := range names {
		if err := os.Mkdir(filepath.Join(home, n), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(home, "f.txt"), nil, 0o644); err != nil {
		t.Fatal(err)
	}

	run := func(p string) (int, []byte) {
		t.Helper()
		cmd, err := ListCmd(p)
		if err != nil {
			t.Fatal(err)
		}
		c := exec.Command(sh, "-c", cmd)
		c.Dir = home
		c.Env = append(os.Environ(), "HOME="+home)
		out, err := c.Output()
		code := 0
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			code = ee.ExitCode()
		} else if err != nil {
			t.Fatalf("exec: %v", err)
		}
		return code, out
	}

	code, out := run("~")
	if code != 0 {
		t.Fatalf("~: código %d; quero 0", code)
	}
	l, err := Parse(out)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	got := append([]string(nil), l.Dirs...)
	want := append([]string(nil), names...)
	sort.Strings(got)
	sort.Strings(want)
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("Dirs = %q; quero %q", got, want)
	}
	if path.Base(l.Path) != filepath.Base(home) {
		t.Errorf("Path = %q; base quero %q", l.Path, filepath.Base(home))
	}
	if l.Parent != path.Dir(l.Path) {
		t.Errorf("Parent = %q; quero path.Dir(Path) = %q", l.Parent, path.Dir(l.Path))
	}
	if _, err := os.Stat(filepath.Join(home, "pwned")); err == nil {
		t.Fatal("pwned existe: a substituição de comando executou")
	}

	if code, out := run("~/a b"); code != 0 {
		t.Fatalf("~/a b: código %d; quero 0", code)
	} else if l, err := Parse(out); err != nil {
		t.Fatalf("~/a b Parse: %v", err)
	} else if path.Base(l.Path) != "a b" {
		t.Errorf("~/a b: Path = %q", l.Path)
	}

	if code, _ := run("~/f.txt"); code != 11 {
		t.Errorf("~/f.txt: código %d; quero 11", code)
	}
	if code, _ := run("~/nada"); code != 10 {
		t.Errorf("~/nada: código %d; quero 10", code)
	}

	if runtime.GOOS != "windows" && os.Geteuid() != 0 {
		trancada := filepath.Join(home, "trancada")
		if err := os.Mkdir(trancada, 0o000); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(trancada, 0o755) })
		if code, _ := run("~/trancada"); code != 12 {
			t.Errorf("~/trancada: código %d; quero 12", code)
		}
	}
}
