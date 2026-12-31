package sessions

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"pier/internal/hosts"
	"pier/internal/registry"
	"pier/internal/tmux"
)

// Prefixos dos comandos que o fake entende. Os builders de tmux e de registry
// geram exatamente estas strings; SnapshotCmd e registry.ReadCmd batem por igualdade.
const (
	newSessionPrefix = "tmux -L pier -f /dev/null start-server "
	newSessionFlag   = " new-session -d -s "
	sendKeysPrefix   = "tmux -L pier send-keys -t "
	killPrefix       = "tmux -L pier kill-session -t "
)

// casRe captura o sha256 esperado que registry.CASCmd embute no script.
var casRe = regexp.MustCompile(`\[ "\$cur" = '\\''([0-9a-f]{64})'\\'' \] \|\| exit 3`)

// fakeClock é o relógio compartilhado pelo fake e pelo serviço.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type fakePane struct {
	activity time.Time
	command  string
	screen   string // o que está visível: o checksum do ContentCmd sai daqui
	cols     int    // tamanho da janela, como o tmux informa em window_width
	rows     int    // tamanho da janela, como o tmux informa em window_height
	title    string // título do painel (#{pane_title}), o que o programa pôs com OSC 2
}

// fakeMachine é uma máquina remota: painéis tmux, registro e atrasos/erros programados.
type fakeMachine struct {
	panes          map[string]*fakePane // nome da sessão tmux -> painel
	host           string               // nome da máquina (#{host}); o curto é o que vem antes do primeiro ponto
	reg            []byte               // conteúdo do sessions.json
	noTmux         bool                 // tmux ausente: a listagem imprime !notmux
	newSessionFail bool                 // new-session falha
	delay          time.Duration        // atraso antes de cada comando (respeita ctx)
	casDelay       time.Duration        // atraso só antes das gravações (sh -c ...), respeita ctx
	err            error                // erro de conexão devolvido por todo comando
	log            []string             // comandos recebidos, em ordem
	sent           map[string][]string  // texto enviado por send-keys, por sessão tmux
	junk           string                 // linhas extras no fim dos checksums (máquina estranha)
	noHash         bool                   // sem seção de checksums
	external       []tmux.ExternalSession // sessões tmux externas (socket padrão)
	snapRead       chan struct{}        // recebe um aviso logo depois que SnapshotCmd leu (teste de corrida)
	beforeCAS      func(m *fakeMachine) // roda uma vez, dentro da máquina, antes da próxima gravação (corrida)
	snapGate       chan struct{}        // se não nil, SnapshotCmd espera ser liberado depois de ler
}

// fakeHost implementa hosts.Runner em memória, com uma máquina por alias.
type fakeHost struct {
	mu       sync.Mutex
	now      func() time.Time
	machines map[string]*fakeMachine
}

var _ hosts.Runner = (*fakeHost)(nil)

func newFakeHost(now func() time.Time) *fakeHost {
	return &fakeHost{now: now, machines: map[string]*fakeMachine{}}
}

// with roda fn com a máquina do alias sob o mutex.
func (f *fakeHost) with(alias string, fn func(m *fakeMachine)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	fn(f.machineLocked(alias))
}

func (f *fakeHost) machineLocked(alias string) *fakeMachine {
	m, ok := f.machines[alias]
	if !ok {
		m = &fakeMachine{panes: map[string]*fakePane{}, sent: map[string][]string{}}
		f.machines[alias] = m
	}
	return m
}

func (f *fakeHost) Run(ctx context.Context, alias, cmd string, stdin []byte) ([]byte, error) {
	var delay, casDelay time.Duration
	var fail error
	f.with(alias, func(m *fakeMachine) { delay, casDelay, fail = m.delay, m.casDelay, m.err })
	if fail != nil {
		return nil, fail
	}
	if delay > 0 {
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if casDelay > 0 && strings.HasPrefix(cmd, "sh -c ") {
		select {
		case <-time.After(casDelay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	f.mu.Lock()
	m := f.machineLocked(alias)
	m.log = append(m.log, cmd)
	out, err := f.exec(m, cmd, stdin)
	read, gate := m.snapRead, m.snapGate
	if gate != nil && cmd == SnapshotCmd() {
		m.snapGate = nil // só a primeira leitura espera; as seguintes passam
	}
	f.mu.Unlock()
	if gate != nil && cmd == SnapshotCmd() {
		read <- struct{}{}
		<-gate
	}
	return out, err
}

func (f *fakeHost) exec(m *fakeMachine, cmd string, stdin []byte) ([]byte, error) {
	switch {
	case cmd == SnapshotCmd():
		return m.snapshot(), nil
	case cmd == registry.ReadCmd():
		return m.reg, nil
	case strings.HasPrefix(cmd, "sh -c "):
		return nil, m.cas(cmd, stdin)
	case strings.HasPrefix(cmd, newSessionPrefix):
		return nil, m.newSession(f.now(), cmd)
	case strings.HasPrefix(cmd, sendKeysPrefix):
		return nil, m.sendKeys(f.now(), cmd)
	case strings.HasPrefix(cmd, killPrefix):
		return nil, m.kill(cmd)
	}
	return nil, &hosts.ExitError{Code: 127, Stderr: "fake: comando desconhecido: " + cmd}
}

// snapshot monta a saída de SnapshotCmd: painéis, linha --PIER--, o registro, os checksums e,
// por fim, a seção --PIER-TITLE-- com host, host curto e título de cada painel.
func (m *fakeMachine) snapshot() []byte {
	var b bytes.Buffer
	if m.noTmux {
		b.WriteString("!notmux\n")
	}
	names := make([]string, 0, len(m.panes))
	for n := range m.panes {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		p := m.panes[n]
		fmt.Fprintf(&b, "%s|%d|%d|%d|%s\n", n, p.activity.Unix(), p.cols, p.rows, p.command)
	}
	b.WriteString("\n--PIER--\n")
	b.Write(m.reg)
	b.WriteString("\n--PIER-HASH--\n")
	if !m.noHash {
		for _, n := range names {
			s := m.panes[n].screen
			fmt.Fprintf(&b, "%s %d %d\n", n, crc32.ChecksumIEEE([]byte(s)), len(s))
		}
	}
	b.WriteString(m.junk)
	b.WriteString("\n" + titleMarker + "\n")
	short, _, _ := strings.Cut(m.host, ".")
	for _, n := range names {
		fmt.Fprintf(&b, "%s %s %s %s\n", n, m.host, short, m.panes[n].title)
	}
	b.WriteString("\n" + extMarker + "\n")
	for _, ex := range m.external {
		fmt.Fprintf(&b, "%s|%d|%d|%s|%s\n", ex.Name, ex.Activity.Unix(), ex.Windows, ex.Command, ex.Path)
	}
	return b.Bytes()
}

// cas grava stdin só se o sha256 atual bater com o esperado; senão sai com 3.
func (m *fakeMachine) cas(cmd string, stdin []byte) error {
	if hook := m.beforeCAS; hook != nil {
		m.beforeCAS = nil
		hook(m)
	}
	mm := casRe.FindStringSubmatch(cmd)
	if mm == nil {
		return &hosts.ExitError{Code: 127, Stderr: "fake: CAS sem hash"}
	}
	sum := sha256.Sum256(m.reg)
	if hex.EncodeToString(sum[:]) != mm[1] {
		return &hosts.ExitError{Code: 3}
	}
	m.reg = append([]byte(nil), stdin...)
	return nil
}

func (m *fakeMachine) newSession(now time.Time, cmd string) error {
	if m.newSessionFail {
		return &hosts.ExitError{Code: 1, Stderr: "simulado: new-session falhou"}
	}
	i := strings.Index(cmd, newSessionFlag)
	if i < 0 {
		return &hosts.ExitError{Code: 1, Stderr: "fake: new-session sem -s"}
	}
	name := firstWord(cmd[i+len(newSessionFlag):])
	if _, ok := m.panes[name]; ok {
		return &hosts.ExitError{Code: 1, Stderr: "duplicate session: " + name}
	}
	var cols, rows int
	if _, err := fmt.Sscanf(cmd[strings.LastIndex(cmd, " -x "):], " -x %d -y %d", &cols, &rows); err != nil {
		return &hosts.ExitError{Code: 1, Stderr: "fake: new-session sem -x/-y"}
	}
	m.panes[name] = &fakePane{activity: now, command: "bash", cols: cols, rows: rows}
	return nil
}

func (m *fakeMachine) sendKeys(now time.Time, cmd string) error {
	rest := strings.TrimPrefix(cmd, sendKeysPrefix)
	name := targetName(rest)
	const flag = " -l "
	i := strings.Index(rest, flag)
	if i < 0 {
		return &hosts.ExitError{Code: 1, Stderr: "fake: send-keys sem -l"}
	}
	text, ok := unshq(rest[i+len(flag):])
	if !ok {
		return &hosts.ExitError{Code: 1, Stderr: "fake: texto mal citado"}
	}
	p, ok := m.panes[name]
	if !ok {
		return &hosts.ExitError{Code: 1, Stderr: "can't find session: " + name}
	}
	m.sent[name] = append(m.sent[name], text)
	p.activity = now
	p.command = firstWord(text)
	return nil
}

func (m *fakeMachine) kill(cmd string) error {
	name := targetName(strings.TrimPrefix(cmd, killPrefix))
	if _, ok := m.panes[name]; !ok {
		return &hosts.ExitError{Code: 1, Stderr: "can't find session: " + name}
	}
	delete(m.panes, name)
	return nil
}

// targetName lê o alvo entre aspas de um comando tmux ('=pier-x:' ou '=pier-x') e devolve o nome da sessão.
func targetName(s string) string {
	t, _ := unshq(s)
	return strings.TrimSuffix(strings.TrimPrefix(t, "="), ":")
}

// firstWord devolve o primeiro campo separado por espaço.
func firstWord(s string) string {
	f := strings.Fields(s)
	if len(f) == 0 {
		return ""
	}
	return f[0]
}

// unshq lê um argumento entre aspas simples como o tmux.Shq gera, até o primeiro espaço
// fora das aspas. Devolve false se as aspas não fecharem.
func unshq(s string) (string, bool) {
	var b strings.Builder
	inQ := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case inQ && c == '\'':
			inQ = false
		case inQ:
			b.WriteByte(c)
		case c == '\'':
			inQ = true
		case c == '\\' && i+1 < len(s):
			i++
			b.WriteByte(s[i])
		case c == ' ':
			return b.String(), true
		default:
			b.WriteByte(c)
		}
	}
	return b.String(), !inQ
}

// --- ajustes e leituras para os testes ---

func (f *fakeHost) commands(alias string) []string {
	var out []string
	f.with(alias, func(m *fakeMachine) { out = append(out, m.log...) })
	return out
}

func (f *fakeHost) sent(alias, id string) []string {
	var out []string
	f.with(alias, func(m *fakeMachine) { out = append(out, m.sent[tmux.SessionName(id)]...) })
	return out
}

func (f *fakeHost) hasPane(alias, id string) bool {
	var ok bool
	f.with(alias, func(m *fakeMachine) { _, ok = m.panes[tmux.SessionName(id)] })
	return ok
}

// update troca o registro v2 da máquina pelo que fn deixar, sem usar o serviço. Pastas e
// sessões que fn não mexe continuam como estavam.
func (f *fakeHost) update(t *testing.T, alias string, fn func(*registry.File)) {
	t.Helper()
	file := f.file(t, alias)
	fn(&file)
	file.Version = registry.KnownVersion
	if file.Folders == nil {
		file.Folders = []registry.Folder{}
	}
	if file.Sessions == nil {
		file.Sessions = []registry.Entry{}
	}
	b, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	f.with(alias, func(m *fakeMachine) { m.reg = append(b, '\n') })
}

// seed põe as entradas dadas no registro da máquina (as pastas ficam como estavam).
func (f *fakeHost) seed(t *testing.T, alias string, entries ...registry.Entry) {
	t.Helper()
	f.update(t, alias, func(file *registry.File) { file.Sessions = entries })
}

// seedFolders põe as pastas dadas no registro da máquina (as sessões ficam como estavam).
func (f *fakeHost) seedFolders(t *testing.T, alias string, folders ...registry.Folder) {
	t.Helper()
	f.update(t, alias, func(file *registry.File) { file.Folders = folders })
}

// file lê e interpreta o registro da máquina.
func (f *fakeHost) file(t *testing.T, alias string) registry.File {
	t.Helper()
	var raw []byte
	f.with(alias, func(m *fakeMachine) { raw = append([]byte(nil), m.reg...) })
	file, err := registry.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return file
}

// entries lê e interpreta o registro da máquina.
func (f *fakeHost) entries(t *testing.T, alias string) []registry.Entry {
	t.Helper()
	var raw []byte
	f.with(alias, func(m *fakeMachine) { raw = append([]byte(nil), m.reg...) })
	file, err := registry.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return file.Sessions
}
