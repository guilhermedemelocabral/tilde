package tmux

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pier/internal/hosts"
)

func eq(t *testing.T, got, want string) {
	t.Helper()
	if got != want {
		t.Fatalf("\ngot:  %q\nwant: %q", got, want)
	}
}

func TestShq(t *testing.T) {
	if got := Shq(`/tmp/pier it/a'b ç`); got != `'/tmp/pier it/a'\''b ç'` {
		t.Fatal(got)
	}
}

// opções do servidor pier, antes do new-session: valem também para a primeira janela.
const wantOpts = ` \; set -g prefix None \; set -g prefix2 None` +
	` \; set -s escape-time 10 \; set -g status off \; set -g mouse on \; set -g history-limit 10000 \; set -g window-size latest` +
	` \; bind -T root MouseDown2Pane 'select-pane -t = ; send-keys -M'` +
	` \; bind -T root MouseDown3Pane 'select-pane -t = ; send-keys -M'` +
	` \; bind -T root M-MouseDown3Pane 'select-pane -t = ; send-keys -M'` +
	wantScroll

// A rolagem do histórico, como vai no comando.
const wantScroll = ` \; set -g mode-keys emacs` +
	` \; bind -T root WheelUpPane "if -F '#{||:#{pane_in_mode},#{||:#{mouse_any_flag},#{alternate_on}}}' 'send-keys -M' 'copy-mode -e'"` +
	` \; bind -T copy-mode Space 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode , 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode '\;' 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode F 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode N 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode P 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode R 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode T 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode X 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode f 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode g 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode n 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode q 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode r 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode t 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-Space 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-a 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-b 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-e 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-f 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-g 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-k 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-n 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-p 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-r 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-s 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-v 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode C-w 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-C-b 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-C-f 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-1 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-2 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-3 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-4 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-5 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-6 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-7 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-8 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-9 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode 'M-<' 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode 'M->' 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-R 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-b 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-f 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-m 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-r 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-v 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-w 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode M-x 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode 'M-{' 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode 'M-}' 'send-keys -X cancel ; send-keys'` +
	` \; bind -T copy-mode Any "if -F '#{!=:#{mouse_x},}' 'select-pane -t =' 'send-keys -X cancel ; send-keys'"`

// Digitar com o histórico rolado: a tecla sai da rolagem e chega ao programa. Com o padrão do tmux 3.4 a letra
// some, ou abre uma pergunta do tmux ("goto line" com g), e só o resto da frase chega: "echo ROLADO" virou
// "ROLADO" (medido em 05/12, evidencia f2/50-terminal-p1.txt e f1/51-digitar-rolado-ensaio-padrao.txt).
func TestServerOptsTypingLeavesScrollAndReachesTheProgram(t *testing.T) {
	cmd := NewSessionCmd("ab12cd34", "/tmp", 80, 24)
	// As letras e sinais que o modo de rolagem do tmux 3.4 (teclas emacs) usa para outra coisa.
	for _, key := range []string{"Space", ",", `'\;'`, "F", "N", "P", "R", "T", "X", "f", "g", "n", "q", "r", "t"} {
		want := ` \; bind -T copy-mode ` + key + ` 'send-keys -X cancel ; send-keys'`
		if !strings.Contains(cmd, want) {
			t.Errorf("falta %q", want)
		}
	}
	// Toda outra tecla; o evento de mouse sem tecla própria (soltar o botão) não tira a rolagem.
	any := ` \; bind -T copy-mode Any "if -F '#{!=:#{mouse_x},}' 'select-pane -t =' 'send-keys -X cancel ; send-keys'"`
	if !strings.Contains(cmd, any) {
		t.Errorf("falta %q", any)
	}
	// As teclas acima são as do modo emacs: o modo não pode depender do EDITOR da máquina.
	if !strings.Contains(cmd, ` \; set -g mode-keys emacs`) {
		t.Errorf("falta fixar mode-keys emacs")
	}
	// Setas, PageUp e Esc seguem com o tmux: rolam e saem da rolagem.
	for _, key := range []string{"Up", "Down", "PPage", "NPage", "Escape", "Home", "End"} {
		if strings.Contains(cmd, `bind -T copy-mode `+key+` `) {
			t.Errorf("a tecla %s do modo de rolagem não pode ser trocada", key)
		}
	}
	if strings.LastIndex(cmd, "bind -T copy-mode") > strings.Index(cmd, "new-session") {
		t.Errorf("as teclas têm de vir antes do new-session")
	}
}

// copyModeKeys lê as teclas de uma tabela copy-mode padrão do tmux: a saída de
// `tmux -L <isolado> -f /dev/null list-keys -T copy-mode`, guardada em testdata (3.4 e 3.5a, medidas em 05/12/2026).
// A tecla é o quarto campo; o tmux mostra algumas entre aspas ("M-{") e o 3.5a escreve C-M-b onde o 3.4 escreve M-C-b.
func copyModeKeys(t *testing.T, file string) []string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", file))
	if err != nil {
		t.Fatal(err)
	}
	var keys []string
	for _, line := range strings.Split(string(raw), "\n") {
		f := strings.Fields(line)
		if len(f) < 5 || f[0] != "bind-key" || f[1] != "-T" || f[2] != "copy-mode" {
			continue
		}
		key := strings.Trim(f[3], `"`)
		if strings.HasPrefix(key, "C-M-") {
			key = "M-C-" + strings.TrimPrefix(key, "C-M-")
		}
		keys = append(keys, key)
	}
	if len(keys) == 0 {
		t.Fatalf("%s: nenhuma tecla lida", file)
	}
	return keys
}

// Com o histórico rolado, toda tecla que a tabela copy-mode padrão do tmux usa para outra coisa sai da rolagem e
// segue para o programa. Ficam com a rolagem só Ctrl+C, Esc, as setas (com ou sem Ctrl e Alt), PageUp, PageDown,
// Home, End e o mouse. Antes, as teclas com Ctrl e Alt paravam no tmux, e Ctrl+R, Ctrl+S e Alt+1 a Alt+9 abriam
// uma pergunta dele: Any só pega a tecla que não tem atalho próprio na tabela (medido em 05/12/2026).
func TestServerOptsEveryCopyModeKeyLeavesScroll(t *testing.T) {
	cmd := NewSessionCmd("ab12cd34", "/tmp", 80, 24)
	keep := map[string]bool{"C-c": true, "Escape": true, "Up": true, "Down": true, "Left": true, "Right": true,
		"M-Up": true, "M-Down": true, "C-Up": true, "C-Down": true, "PPage": true, "NPage": true, "Home": true, "End": true}
	for _, file := range []string{"copy-mode-tmux-3.4.txt", "copy-mode-tmux-3.5a.txt"} {
		for _, key := range copyModeKeys(t, file) {
			arg := key
			if strings.ContainsAny(key, `\;<>{}`) {
				arg = "'" + key + "'" // o comando passa por um shell
			}
			bound := strings.Contains(cmd, ` \; bind -T copy-mode `+arg+` 'send-keys -X cancel ; send-keys'`)
			mouse := strings.Contains(key, "Mouse") || strings.Contains(key, "Wheel") || strings.Contains(key, "Click")
			switch {
			case keep[key] || mouse:
				if strings.Contains(cmd, `bind -T copy-mode `+arg+` `) {
					t.Errorf("%s: a tecla %s fica com a rolagem e não pode ser trocada", file, key)
				}
			case !bound:
				t.Errorf("%s: a tecla %s da tabela copy-mode não sai da rolagem", file, key)
			}
		}
	}
}

// Programa em tela cheia que não pediu mouse (agy, codex, less): a roda não entra no modo de rolagem do tmux,
// que ali não tem o que rolar e engolia a tecla seguinte (medido em 05/12, evidencia f2/20-rastro-p1.txt e
// f1/26-modos-dos-agentes.txt). Nada é mandado ao programa: send-keys -M só entrega a quem pediu mouse.
func TestServerOptsWheelStaysOutOfFullScreenPrograms(t *testing.T) {
	cmd := NewSessionCmd("ab12cd34", "/tmp", 80, 24)
	want := ` \; bind -T root WheelUpPane "if -F '#{||:#{pane_in_mode},#{||:#{mouse_any_flag},#{alternate_on}}}' 'send-keys -M' 'copy-mode -e'"`
	if !strings.Contains(cmd, want) {
		t.Fatalf("falta %q em:\n%s", want, cmd)
	}
	// A roda nunca vira seta: seta para cima troca o texto do campo de um agente.
	for _, bad := range []string{"send-keys Up", "send-keys -N", "send-keys Down"} {
		if strings.Contains(cmd, bad) {
			t.Errorf("o comando não pode ter %q", bad)
		}
	}
}

// A área de transferência do tmux fica no padrão (set-clipboard external): o motor não liga "on". Medido em
// 05/12/2026 num servidor isolado, tmux 3.4: com "on", um programa do painel pergunta "ESC ] 52 ; c ; ? BEL" e
// recebe em base64 o trecho automático mais recente do servidor (o último arrasto, de qualquer tarefa da
// máquina); com "external" não recebe nada (docs/specs/2026-12-05-login-terminal-colar-verificacao.md).
func TestServerOptsKeepClipboardReadClosed(t *testing.T) {
	cmd := NewSessionCmd("ab12cd34", "/tmp", 80, 24)
	if strings.Contains(cmd, "set-clipboard") {
		t.Fatalf("o comando não pode mexer em set-clipboard:\n%s", cmd)
	}
}

// O botão do meio e o direito só passam o clique ao programa que pediu mouse. O padrão do tmux 3.4 cola o
// último trecho copiado no programa (botão do meio) e abre um menu com Kill e Respawn (botão direito): medido em
// 05/12, evidencia f1/10-copiar-colar-p1.txt e f1/20-rastro-p1.txt.
func TestServerOptsMiddleAndRightClickOnlyReachTheProgram(t *testing.T) {
	cmd := NewSessionCmd("ab12cd34", "/tmp", 80, 24)
	for _, key := range []string{"MouseDown2Pane", "MouseDown3Pane", "M-MouseDown3Pane"} {
		want := ` \; bind -T root ` + key + ` 'select-pane -t = ; send-keys -M'`
		if !strings.Contains(cmd, want) {
			t.Errorf("falta %q em:\n%s", want, cmd)
		}
	}
	for _, bad := range []string{"paste-buffer", "display-menu", "unbind"} {
		if strings.Contains(cmd, bad) {
			t.Errorf("o comando não pode ter %q:\n%s", bad, cmd)
		}
	}
	// As teclas vêm antes do new-session: a primeira janela já nasce com elas.
	if strings.Index(cmd, "bind -T root") > strings.Index(cmd, "new-session") {
		t.Errorf("as teclas do mouse têm de vir antes do new-session:\n%s", cmd)
	}
}

func TestNewSessionCmd(t *testing.T) {
	want := `tmux -L pier -f /dev/null start-server` + wantOpts +
		` \; new-session -d -s pier-ab12cd34 -c '/home/usuario/app' -x 120 -y 40`
	eq(t, NewSessionCmd("ab12cd34", "/home/usuario/app", 120, 40), want)
}

func TestNewSessionCmdEscapesHash(t *testing.T) {
	// tmux expande formatos em -c: "#" tem de virar "##" para sair literal.
	want := `tmux -L pier -f /dev/null start-server` + wantOpts +
		` \; new-session -d -s pier-ab12cd34 -c '/home/u/Notes##Ideas##(x)' -x 120 -y 40`
	eq(t, NewSessionCmd("ab12cd34", "/home/u/Notes#Ideas#(x)", 120, 40), want)
}

func TestEscapeFormat(t *testing.T) {
	cases := map[string]string{
		"/home/u/Notes#Ideas#(x)": "/home/u/Notes##Ideas##(x)",
		"/a#[b":                   "/a#[b",
		"/a#S#[x":                 "/a##S#[x",
		"/a##b":                   "/a####b",
		"/plain":                  "/plain",
	}
	for in, want := range cases {
		eq(t, escapeFormat(in), want)
	}
}

func TestSendTextCmd(t *testing.T) {
	// Alvo de painel: "=nome:" (sessão exata, janela atual). Sem os dois-pontos o tmux 3.4 não acha o painel.
	want := `tmux -L pier send-keys -t '=pier-ab12cd34:' -l 'claude --continue' \; send-keys -t '=pier-ab12cd34:' Enter`
	eq(t, SendTextCmd("ab12cd34", "claude --continue"), want)
}

func TestKillAttachList(t *testing.T) {
	eq(t, KillCmd("ab12cd34"), `tmux -L pier kill-session -t '=pier-ab12cd34'`)
	eq(t, AttachCmd("ab12cd34", false), `exec tmux -u -L pier attach-session -t '=pier-ab12cd34'`)
	eq(t, AttachCmd("ab12cd34", true), `exec tmux -u -L pier attach-session -f ignore-size -t '=pier-ab12cd34'`)
	eq(t, ListCmd(), `command -v tmux >/dev/null || echo '!notmux'; tmux -L pier list-panes -a -F '#{session_name}|#{window_activity}|#{window_width}|#{window_height}|#{pane_current_command}' 2>/dev/null || true`)
}

func TestParseList(t *testing.T) {
	panes, err := ParseList([]byte("pier-a1|1793557513|120|40|claude\nmine|1|80|24|bash\npier-b2|1793557000|200|50|bash\n"))
	if err != nil {
		t.Fatal(err)
	}
	if len(panes) != 2 {
		t.Fatalf("panes = %d, want 2: %+v", len(panes), panes)
	}
	if panes[0].Session != "pier-a1" || panes[0].Command != "claude" {
		t.Fatalf("pane 0 = %+v", panes[0])
	}
	if panes[0].Cols != 120 || panes[0].Rows != 40 {
		t.Fatalf("pane 0 size = %dx%d, want 120x40", panes[0].Cols, panes[0].Rows)
	}
	if !panes[0].Activity.Equal(time.Unix(1793557513, 0)) {
		t.Fatalf("activity = %v", panes[0].Activity)
	}
	if panes[1].Session != "pier-b2" || panes[1].Cols != 200 || panes[1].Rows != 50 {
		t.Fatalf("pane 1 = %+v", panes[1])
	}
}

func TestParseListKeepsPipesInCommand(t *testing.T) {
	panes, err := ParseList([]byte("pier-a1|1|80|24|sh|x\n"))
	if err != nil {
		t.Fatal(err)
	}
	if len(panes) != 1 || panes[0].Command != "sh|x" {
		t.Fatalf("panes = %+v, want comando \"sh|x\"", panes)
	}
}

func TestParseListRejectsBadLines(t *testing.T) {
	for _, in := range []string{"pier-a1|1793557513|claude\n", "pier-a1|1|x|40|bash\n", "pier-a1|1|80|y|bash\n"} {
		if _, err := ParseList([]byte(in)); err == nil {
			t.Fatalf("ParseList(%q) sem erro", in)
		}
	}
}

func TestParseListNoTmux(t *testing.T) {
	_, err := ParseList([]byte("!notmux\n"))
	if !errors.Is(err, ErrNoTmux) {
		t.Fatalf("err = %v, want ErrNoTmux", err)
	}
}

func TestIsNoSession(t *testing.T) {
	cases := []struct {
		err  error
		want bool
	}{
		{&hosts.ExitError{Code: 1, Stderr: "can't find session: pier-x\n"}, true},
		{&hosts.ExitError{Code: 1, Stderr: "no server running on /tmp/tmux-0/pier\n"}, true},
		{&hosts.ExitError{Code: 1, Stderr: "error connecting to /tmp/tmux-1000/pier-doesnotexist (No such file or directory)\n"}, true},
		{&hosts.ExitError{Code: 1, Stderr: "error connecting to /tmp/tmux-1000/pier (Permission denied)\n"}, false},
		{&hosts.ExitError{Code: 1, Stderr: "permission denied\n"}, false},
		{errors.New("can't find session"), false},
		{nil, false},
	}
	for i, c := range cases {
		if got := IsNoSession(c.err); got != c.want {
			t.Fatalf("case %d: IsNoSession(%v) = %v, want %v", i, c.err, got, c.want)
		}
	}
}

func TestTitlesCmd(t *testing.T) {
	eq(t, TitlesCmd(), `tmux -L pier list-panes -a -F '#{session_name} #{host} #{host_short} #{pane_title}' 2>/dev/null || true`)
}

func TestParseTitles(t *testing.T) {
	out := []byte("pier-ab12 ryzen.lan ryzen ✳ Corrige | login\r\noutra x y z\npier-cd34 h h \n")
	got := ParseTitles(out)
	if len(got) != 2 {
		t.Fatalf("títulos = %d, quer 2: %+v", len(got), got)
	}
	want := PaneTitle{Host: "ryzen.lan", HostShort: "ryzen", Title: "✳ Corrige | login"}
	if got["pier-ab12"] != want {
		t.Fatalf("pier-ab12 = %+v, quer %+v", got["pier-ab12"], want)
	}
	if _, ok := got["outra"]; ok {
		t.Fatal("linha sem o prefixo pier- não deveria entrar")
	}
	if pt, ok := got["pier-cd34"]; !ok || pt.Title != "" || pt.Host != "h" {
		t.Fatalf("pier-cd34 = %+v (ok %v), quer título vazio", pt, ok)
	}
}

func TestParseTitlesEmpty(t *testing.T) {
	if got := ParseTitles(nil); got == nil || len(got) != 0 {
		t.Fatalf("ParseTitles(nil) = %v, quer mapa vazio não nulo", got)
	}
}

func TestValidExternalName(t *testing.T) {
	valid := []string{"dev", "work_1", "api.v2", "my-session-3", "A"}
	for _, n := range valid {
		if !ValidExternalName(n) {
			t.Errorf("ValidExternalName(%q) = false, quer true", n)
		}
	}
	invalid := []string{
		"",
		"-flag",
		"pier-abc123",
		"pier-",
		"a b",
		"a;id",
		"a$(id)",
		"a/b",
		"a|b",
		strings.Repeat("a", 129),
	}
	for _, n := range invalid {
		if ValidExternalName(n) {
			t.Errorf("ValidExternalName(%q) = true, quer false", n)
		}
	}
}

func TestExternalListAndAttachCmd(t *testing.T) {
	eq(t, ExternalListCmd(), `tmux list-sessions -F '#{session_name}|#{session_activity}|#{session_windows}|#{pane_current_command}|#{pane_current_path}' 2>/dev/null || true`)
	if strings.Contains(ExternalListCmd(), "-L pier") {
		t.Fatal("ExternalListCmd não deve usar -L pier")
	}
	eq(t, AttachExternalCmd("dev.1"), `exec tmux -u attach-session -t '=dev.1'`)
	if strings.Contains(AttachExternalCmd("dev.1"), "-L pier") {
		t.Fatal("AttachExternalCmd não deve usar -L pier")
	}
}

func TestParseExternalList(t *testing.T) {
	out := []byte(strings.Join([]string{
		"dev|1793557513|2|zsh|/home/u/proj|pipe",
		"pier-ab12|1793557513|1|claude|/home/u",
		"-bad|1793557513|1|sh|/tmp",
		"bad;rm|1793557513|1|sh|/tmp",
		"badts|nope|1|sh|/tmp",
		"badwins|1793557513|-1|sh|/tmp",
		"incomplete|1793557513|1|sh",
		"ops_2|1793557600|3|htop|/srv/app\r",
		"",
	}, "\n"))
	got := ParseExternalList(out)
	if len(got) != 2 {
		t.Fatalf("ParseExternalList() = %+v, quer 2 entradas", got)
	}
	if got[0].Name != "dev" || got[0].Windows != 2 || got[0].Command != "zsh" || got[0].Path != "/home/u/proj|pipe" || got[0].Activity.Unix() != 1793557513 {
		t.Fatalf("got[0] = %+v", got[0])
	}
	if got[1].Name != "ops_2" || got[1].Windows != 3 || got[1].Command != "htop" || got[1].Path != "/srv/app" {
		t.Fatalf("got[1] = %+v", got[1])
	}
	if empty := ParseExternalList(nil); empty == nil || len(empty) != 0 {
		t.Fatalf("ParseExternalList(nil) = %v, quer slice vazio não nulo", empty)
	}
}
