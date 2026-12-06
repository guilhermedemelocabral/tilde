//go:build integration

// Teste contra máquinas reais. Rodar com:
//
//	PIER_IT_TARGETS="user@host:porta,..." PIER_IT_KEY=caminho/da/chave go test -tags integration ./internal/itest/ -v
//
// Nunca executa kill-server: mata só sessões pier-it* e remove só entradas it* do registro.
package itest

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"pier/internal/hosts"
	"pier/internal/registry"
	"pier/internal/sessions"
	"pier/internal/sshx"
	"pier/internal/store"
	"pier/internal/tmux"
)

// checksumRe casa o "<crc> <bytes>" do cksum, com bytes > 0 (a tela nunca é vazia).
var checksumRe = regexp.MustCompile(`^\d+ [1-9]\d*$`)

// memKeys é um known_hosts em memória, preenchido na primeira discagem (TOFU).
type memKeys map[string]string

func (m memKeys) Lookup(hostport string) (string, bool) {
	v, ok := m[hostport]
	return v, ok
}

// parseTarget lê "user@host:porta".
func parseTarget(s string) (sshx.Target, error) {
	user, rest, ok := strings.Cut(s, "@")
	if !ok {
		return sshx.Target{}, fmt.Errorf("alvo sem usuário: %q", s)
	}
	i := strings.LastIndex(rest, ":")
	if i < 0 {
		return sshx.Target{}, fmt.Errorf("alvo sem porta: %q", s)
	}
	port, err := strconv.Atoi(rest[i+1:])
	if err != nil {
		return sshx.Target{}, fmt.Errorf("porta inválida em %q: %w", s, err)
	}
	return sshx.Target{User: user, Host: rest[:i], Port: port}, nil
}

func ctx30() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 30*time.Second)
}

func runCmd(t *testing.T, pool *hosts.Pool, alias, cmd string) []byte {
	t.Helper()
	ctx, cancel := ctx30()
	defer cancel()
	out, err := pool.Run(ctx, alias, cmd, nil)
	if err != nil {
		t.Fatalf("comando %q: %v", cmd, err)
	}
	return out
}

// setupPool lê os alvos do ambiente, confia nas host keys (TOFU em memória) e devolve um
// Pool com um alias "t<i>" por alvo, na mesma ordem.
func setupPool(t *testing.T) (*hosts.Pool, []sshx.Target) {
	t.Helper()
	spec := os.Getenv("PIER_IT_TARGETS")
	if spec == "" {
		t.Skip("PIER_IT_TARGETS não definido")
	}
	keyPath := os.Getenv("PIER_IT_KEY")
	if keyPath == "" {
		t.Fatal("PIER_IT_KEY não definido")
	}
	signer, err := sshx.LoadSigner(keyPath)
	if err != nil {
		t.Fatalf("chave: %v", err)
	}

	// O registro de teste fica num diretório próprio: o registro de verdade das máquinas
	// (.local/state/pier) nunca é escrito pelos testes de integração.
	prevState := registry.StateDir
	if err := registry.SetStateDir(".local/state/pier-it"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { registry.StateDir = prevState })

	var targets []sshx.Target
	for _, s := range strings.Split(spec, ",") {
		tg, err := parseTarget(strings.TrimSpace(s))
		if err != nil {
			t.Fatal(err)
		}
		targets = append(targets, tg)
	}

	keys := memKeys{}
	d := &sshx.Dialer{Signer: signer, HostKeys: keys, Timeout: 15 * time.Second}

	// TOFU: confia na host key devolvida na primeira discagem; mudança depois disso falha.
	for _, tg := range targets {
		ctx, cancel := ctx30()
		c, err := d.Dial(ctx, tg)
		cancel()
		var hke *sshx.HostKeyError
		if errors.As(err, &hke) && !hke.Mismatch {
			t.Logf("%s: host key %s (primeiro uso, confiada em memória)", hke.HostPort, hke.Fingerprint)
			keys[hke.HostPort] = hke.Key
			ctx, cancel = ctx30()
			c, err = d.Dial(ctx, tg)
			cancel()
		}
		if err != nil {
			t.Fatalf("discagem %s: %v", tg.HostPort(), err)
		}
		c.Close()
	}

	aliases := map[string]sshx.Target{}
	for i, tg := range targets {
		aliases[fmt.Sprintf("t%d", i)] = tg
	}
	pool := hosts.NewPool(d, func(alias string) (sshx.Target, error) {
		tg, ok := aliases[alias]
		if !ok {
			return sshx.Target{}, fmt.Errorf("alias desconhecido %q", alias)
		}
		return tg, nil
	})
	t.Cleanup(func() { pool.Close() })
	return pool, targets
}

func TestIntegration(t *testing.T) {
	pool, targets := setupPool(t)
	for i, tg := range targets {
		alias := fmt.Sprintf("t%d", i)
		t.Run(tg.HostPort(), func(t *testing.T) {
			runTarget(t, pool, alias)
		})
	}
}

// TestAttachRealSession anexa pelo Pool.Attach a uma sessão tmux real, como o WebSocket
// faz: confere o tamanho do PTY antes e depois de um resize. Mata só a sessão pier-it* criada.
func TestAttachRealSession(t *testing.T) {
	pool, targets := setupPool(t)
	for i, tg := range targets {
		alias := fmt.Sprintf("t%d", i)
		t.Run(tg.HostPort(), func(t *testing.T) {
			attachRealSession(t, pool, alias)
		})
	}
}

func attachRealSession(t *testing.T, pool *hosts.Pool, alias string) {
	id := "it" + store.NewID()
	name := tmux.SessionName(id)
	t.Cleanup(func() {
		ctx, cancel := ctx30()
		defer cancel()
		if _, err := pool.Run(ctx, alias, tmux.KillCmd(id), nil); err != nil && !tmux.IsNoSession(err) {
			t.Logf("limpeza: kill %s: %v", name, err)
		}
	})
	runCmd(t, pool, alias, tmux.NewSessionCmd(id, "/tmp", 120, 40))

	ctx, cancel := ctx30()
	st, err := pool.Attach(ctx, alias, tmux.AttachCmd(id, false), 120, 40)
	cancel()
	if err != nil {
		t.Fatalf("Attach %s: %v", name, err)
	}
	t.Cleanup(func() { st.Close() })
	out := pumpOutput(st)

	if _, err := st.Write([]byte("stty size\n")); err != nil {
		t.Fatalf("escrita: %v", err)
	}
	if got := waitFor(t, out, "40 120"); !strings.Contains(got, "40 120") {
		t.Fatalf("antes do resize: %q", got)
	}

	if err := st.Resize(100, 30); err != nil {
		t.Fatalf("Resize: %v", err)
	}
	if _, err := st.Write([]byte("stty size\n")); err != nil {
		t.Fatalf("escrita: %v", err)
	}
	waitFor(t, out, "30 100")
}

// pumpOutput lê o stream numa goroutine e entrega os pedaços por canal; fecha o canal no fim.
func pumpOutput(st hosts.Stream) <-chan []byte {
	ch := make(chan []byte, 64)
	go func() {
		defer close(ch)
		buf := make([]byte, 4096)
		for {
			n, err := st.Read(buf)
			if n > 0 {
				ch <- append([]byte(nil), buf[:n]...)
			}
			if err != nil {
				return
			}
		}
	}()
	return ch
}

// waitFor lê a saída até conter want (ou falha depois de 15 s) e devolve o que leu.
func waitFor(t *testing.T, ch <-chan []byte, want string) string {
	t.Helper()
	var acc strings.Builder
	deadline := time.After(15 * time.Second)
	for !strings.Contains(acc.String(), want) {
		select {
		case b, ok := <-ch:
			if !ok {
				t.Fatalf("stream terminou antes de %q; saída: %q", want, acc.String())
			}
			acc.Write(b)
		case <-deadline:
			t.Fatalf("timeout esperando %q; saída: %q", want, acc.String())
		}
	}
	return acc.String()
}

// dirs são as pastas testadas: "#" seguido de letra e "#[" (marcador de estilo do tmux).
var dirs = []string{"/tmp/pier it/a'b ç#S", "/tmp/pier it/x#[y"}

func runTarget(t *testing.T, pool *hosts.Pool, alias string) {
	for _, dir := range dirs {
		t.Run(dir, func(t *testing.T) {
			runSession(t, pool, alias, dir)
		})
	}
	t.Run("duas sessões vivas", func(t *testing.T) {
		twoSessions(t, pool, alias)
	})
}

func runSession(t *testing.T, pool *hosts.Pool, alias, dir string) {
	id := "it" + store.NewID()
	name := tmux.SessionName(id)

	// Limpeza registrada antes de qualquer efeito, para valer mesmo se o teste falhar.
	t.Cleanup(func() { cleanup(t, pool, alias, id) })

	runCmd(t, pool, alias, "mkdir -p "+tmux.Shq(dir))
	runCmd(t, pool, alias, tmux.NewSessionCmd(id, dir, 120, 40))
	checkServerOpts(t, pool, alias)

	// 2. pwd da sessão, lido pelo capture-pane.
	runCmd(t, pool, alias, tmux.SendTextCmd(id, "pwd"))
	time.Sleep(500 * time.Millisecond)
	var pane string
	deadline := time.Now().Add(5 * time.Second)
	for {
		pane = string(runCmd(t, pool, alias, "tmux -L pier capture-pane -p -t "+name))
		if strings.Contains(pane, dir) || time.Now().After(deadline) {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if !strings.Contains(pane, dir) {
		t.Fatalf("pwd na sessão não mostra %q; capture-pane:\n%s", dir, pane)
	}

	// 3. ListCmd mostra a sessão com atividade recente.
	panes, err := tmux.ParseList(runCmd(t, pool, alias, tmux.ListCmd()))
	if err != nil {
		t.Fatalf("ParseList: %v", err)
	}
	var found *tmux.Pane
	for i := range panes {
		if panes[i].Session == name {
			found = &panes[i]
		}
	}
	if found == nil {
		t.Fatalf("sessão %s ausente da listagem: %+v", name, panes)
	}
	if age := math.Abs(time.Since(found.Activity).Seconds()); age >= 10 {
		t.Fatalf("atividade de %s a %.1f s de agora (esperado < 10 s)", name, age)
	}

	// 3b. SnapshotCmd traz o checksum da tela do painel: uma linha "<crc> <bytes>" para a sessão.
	hashes, err := sessions.SnapshotHashes(runCmd(t, pool, alias, sessions.SnapshotCmd()))
	if err != nil {
		t.Fatalf("SnapshotHashes: %v", err)
	}
	if h, ok := hashes[name]; !ok || !checksumRe.MatchString(h) {
		t.Fatalf("checksum de %s = %q (presente %v), quer \"<crc> <bytes>\" com bytes > 0", name, h, ok)
	}

	// 4. window-size latest no tmux do alvo.
	opt := strings.TrimSpace(string(runCmd(t, pool, alias, "tmux -L pier show-options -g window-size")))
	if opt != "window-size latest" {
		t.Fatalf("show-options: %q, want %q", opt, "window-size latest")
	}

	// 5. Duas escritas concorrentes no registro: as duas entradas precisam sobreviver.
	ids := []string{"it" + store.NewID(), "it" + store.NewID()}
	errs := make([]error, len(ids))
	var wg sync.WaitGroup
	for i := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx, cancel := ctx30()
			defer cancel()
			errs[i] = registry.Modify(ctx, pool, alias, func(f *registry.File) error {
				f.Sessions = append(f.Sessions, registry.Entry{
					ID: ids[i], Dir: dir, Cmd: "bash", Order: i, Created: time.Now(),
				})
				return nil
			})
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("Modify %d: %v", i, err)
		}
	}
	reg, err := registry.Parse(runCmd(t, pool, alias, registry.ReadCmd()))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	for _, want := range ids {
		if !hasID(reg, want) {
			t.Fatalf("entrada %s perdida; registro: %+v", want, reg.Sessions)
		}
	}
}

// checkServerOpts confere no servidor pier do alvo as opções que NewSessionCmd põe antes do
// new-session: prefixo do tmux desligado (prefix e prefix2), escape-time 10 e histórico 10000.
func checkServerOpts(t *testing.T, pool *hosts.Pool, alias string) {
	t.Helper()
	want := map[string]string{
		"tmux -L pier show -g prefix":        "prefix None",
		"tmux -L pier show -g prefix2":       "prefix2 None",
		"tmux -L pier show -s escape-time":   "escape-time 10",
		"tmux -L pier show -g history-limit": "history-limit 10000",
	}
	for cmd, w := range want {
		if got := strings.TrimSpace(string(runCmd(t, pool, alias, cmd))); got != w {
			t.Fatalf("%s = %q, quer %q", cmd, got, w)
		}
	}
}

// twoSessions cria duas sessões pier-it vivas ao mesmo tempo no alvo. A segunda é criada com a
// primeira rodando: antes, o unbind da cadeia falhava nesse caso e o new-session não rodava.
// As duas aparecem na listagem e as opções continuam certas depois da segunda.
func twoSessions(t *testing.T, pool *hosts.Pool, alias string) {
	dir := "/tmp/pier it/dois"
	ids := []string{"it" + store.NewID(), "it" + store.NewID()}
	for _, id := range ids {
		t.Cleanup(func() { cleanup(t, pool, alias, id) })
	}
	runCmd(t, pool, alias, "mkdir -p "+tmux.Shq(dir))
	for _, id := range ids {
		runCmd(t, pool, alias, tmux.NewSessionCmd(id, dir, 120, 40))
	}
	checkServerOpts(t, pool, alias)
	panes, err := tmux.ParseList(runCmd(t, pool, alias, tmux.ListCmd()))
	if err != nil {
		t.Fatalf("ParseList: %v", err)
	}
	for _, id := range ids {
		found := false
		for _, p := range panes {
			found = found || p.Session == tmux.SessionName(id)
		}
		if !found {
			t.Fatalf("sessão %s ausente da listagem com as duas vivas: %+v", tmux.SessionName(id), panes)
		}
	}
}

func hasID(f registry.File, id string) bool {
	for _, e := range f.Sessions {
		if e.ID == id {
			return true
		}
	}
	return false
}

// cleanup mata só a sessão pier-it* criada aqui e remove só entradas it* do registro.
func cleanup(t *testing.T, pool *hosts.Pool, alias, id string) {
	ctx, cancel := ctx30()
	defer cancel()
	if _, err := pool.Run(ctx, alias, tmux.KillCmd(id), nil); err != nil && !tmux.IsNoSession(err) {
		t.Logf("limpeza: kill %s: %v", tmux.SessionName(id), err)
	}
	ctx2, cancel2 := ctx30()
	defer cancel2()
	err := registry.Modify(ctx2, pool, alias, func(f *registry.File) error {
		kept := f.Sessions[:0]
		for _, e := range f.Sessions {
			if !strings.HasPrefix(e.ID, "it") {
				kept = append(kept, e)
			}
		}
		f.Sessions = kept
		return nil
	})
	if err != nil {
		t.Logf("limpeza: registro: %v", err)
	}
}
