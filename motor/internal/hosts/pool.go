// Package hosts guarda conexões SSH por alias e executa comandos sobre elas.
package hosts

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"

	"pier/internal/sshx"
)

// Runner executa um comando remoto num alias e devolve a saída padrão.
type Runner interface {
	Run(ctx context.Context, alias, cmd string, stdin []byte) ([]byte, error)
}

// ExitError indica comando remoto com código de saída diferente de zero.
type ExitError struct {
	Code   int
	Stderr string
}

func (e *ExitError) Error() string {
	return fmt.Sprintf("comando saiu com código %d: %s", e.Code, e.Stderr)
}

var (
	errPoolClosed = errors.New("pool fechado")
	errForgotten  = errors.New("conexão esquecida durante a discagem; tente de novo")
)

// probeTimeout é quanto esperar a resposta do keepalive da conexão de controle antes de dar a conexão como morta.
const probeTimeout = 2 * time.Second

// idleProbeTimeout é quanto esperar a sonda de uma conexão de controle ociosa antes de reusá-la.
const idleProbeTimeout = time.Second

// keepaliveMisses são as sondas seguidas sem resposta que fecham um terminal.
const keepaliveMisses = 3

// Keepalive dos terminais (conexão própria) e reuso da conexão de controle. Variáveis para os testes encurtarem.
var (
	streamKeepaliveInterval = 10 * time.Second
	streamKeepaliveTimeout  = 5 * time.Second
	// controlIdleAfter: conexão de controle parada por mais disto é sondada antes de ser reusada.
	controlIdleAfter = 10 * time.Second
)

// slot é a conexão de controle de um alias. done fecha quando a discagem termina;
// c e err só são lidos depois disso. used é a última vez em que a conexão foi entregue (sob mu).
type slot struct {
	done chan struct{}
	c    *ssh.Client
	err  error
	used time.Time
}

// Pool mantém uma conexão de controle SSH por alias (usada por Run) e a reabre
// quando ela cai. Discagens são por alias: uma máquina offline não bloqueia as outras.
// Terminais (Attach) usam conexão própria e não passam pelo pool.
type Pool struct {
	d       *sshx.Dialer
	resolve func(alias string) (sshx.Target, error)

	mu     sync.Mutex // protege slots e closed; nunca fica preso durante discagem
	slots  map[string]*slot
	closed bool
}

var _ Runner = (*Pool)(nil)

// NewPool cria um pool vazio. resolve converte alias em destino.
func NewPool(d *sshx.Dialer, resolve func(alias string) (sshx.Target, error)) *Pool {
	return &Pool{d: d, resolve: resolve, slots: map[string]*slot{}}
}

// Run executa cmd no alias pela conexão de controle compartilhada. Devolve a saída
// padrão; código de saída diferente de zero vira *ExitError com o stderr capturado.
// Se o comando terminou, o resultado dele vale mesmo que ctx tenha expirado logo
// depois. Se ctx expirar antes, Run volta ctx.Err() na hora, sem esperar o comando
// nem o fechamento da sessão. Em seguida o keepalive verifica a conexão compartilhada,
// que só cai se não responder.
func (p *Pool) Run(ctx context.Context, alias, cmd string, stdin []byte) ([]byte, error) {
	c, s, err := p.session(ctx, alias)
	if err != nil {
		return nil, err
	}

	var out, errb bytes.Buffer
	s.Stdout = &out
	s.Stderr = &errb
	s.Stdin = bytes.NewReader(stdin)

	// s.Run roda em goroutine: com stdin travado ou peer congelado ele pode não voltar.
	// Os buffers só são lidos depois que o resultado chega por done.
	done := make(chan error, 1)
	go func() { done <- s.Run(cmd) }()

	var runErr error
	select {
	case runErr = <-done:
	case <-ctx.Done():
		p.probeAsync(alias, c)
		go s.Close()
		select {
		case r := <-done:
			// R9: comando que terminou vence a expiração.
			runErr = decide(r, true, ctx.Err())
		default:
			return nil, ctx.Err()
		}
	}
	go s.Close()

	err = runErr
	if err == nil {
		return out.Bytes(), nil
	}
	var ee *ssh.ExitError
	if errors.As(err, &ee) {
		return out.Bytes(), &ExitError{Code: ee.ExitStatus(), Stderr: errb.String()}
	}
	return out.Bytes(), err
}

// decide escolhe o resultado de Run. Um comando que terminou (com ou sem código de
// saída) vence a expiração do ctx: o efeito já aconteceu, e quem chamou não deve
// repetir a operação. Se o comando não terminou e o ctx expirou, vale ctxErr.
func decide(runErr error, fired bool, ctxErr error) error {
	var ee *ssh.ExitError
	if runErr == nil || errors.As(runErr, &ee) {
		return runErr
	}
	if fired {
		return ctxErr
	}
	return runErr
}

// Close fecha as conexões de controle do pool. Discagens em curso fecham ao terminar.
func (p *Pool) Close() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed = true
	var first error
	for alias, sl := range p.slots {
		if sl.c != nil {
			if err := sl.c.Close(); err != nil && first == nil {
				first = err
			}
		}
		delete(p.slots, alias)
	}
	return first
}

// Forget tira do cache a conexão de controle do alias e a fecha; a próxima chamada disca de
// novo. Usado quando o alias some ou aponta para outra máquina. Discagem em curso não entra
// no cache quando termina (dial fecha a conexão).
func (p *Pool) Forget(alias string) {
	p.mu.Lock()
	sl := p.slots[alias]
	delete(p.slots, alias)
	p.mu.Unlock()
	if sl == nil {
		return
	}
	select {
	case <-sl.done:
		if sl.c != nil {
			sl.c.Close()
		}
	default:
	}
}

// client devolve a conexão de controle do alias. Se não houver, uma única discagem é
// feita por alias e os demais chamadores esperam por ela, mas só até o próprio ctx terminar.
// idle diz se a conexão ficou parada por mais de controlIdleAfter desde a última entrega.
func (p *Pool) client(ctx context.Context, alias string) (c *ssh.Client, idle bool, err error) {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return nil, false, errPoolClosed
	}
	sl := p.slots[alias]
	if sl == nil {
		sl = &slot{done: make(chan struct{})}
		p.slots[alias] = sl
		go p.dial(alias, sl)
	}
	p.mu.Unlock()

	select {
	case <-sl.done:
	case <-ctx.Done():
		return nil, false, ctx.Err()
	}
	if sl.err != nil {
		return nil, false, sl.err
	}
	p.mu.Lock()
	idle = time.Since(sl.used) > controlIdleAfter
	sl.used = time.Now()
	p.mu.Unlock()
	return sl.c, idle, nil
}

// dial roda fora de qualquer lock. Usa context.Background: quem chamou pode
// desistir sem derrubar a discagem dos outros; o timeout do Dialer a limita.
func (p *Pool) dial(alias string, sl *slot) {
	var c *ssh.Client
	t, err := p.resolve(alias)
	if err == nil {
		c, err = p.d.Dial(context.Background(), t)
	}
	p.mu.Lock()
	switch {
	case err == nil && p.closed:
		c.Close()
		c, err = nil, errPoolClosed
	case err == nil && p.slots[alias] != sl:
		c.Close() // esquecida enquanto discava
		c, err = nil, errForgotten
	}
	if err != nil && p.slots[alias] == sl {
		delete(p.slots, alias)
	}
	sl.used = time.Now()
	sl.c, sl.err = c, err
	p.mu.Unlock()
	close(sl.done)
}

// drop tira c do cache (se ainda for o cacheado) e fecha a conexão, o que
// também destrava qualquer chamada presa nela.
func (p *Pool) drop(alias string, c *ssh.Client) {
	p.mu.Lock()
	if sl := p.slots[alias]; sl != nil && sl.c == c {
		delete(p.slots, alias)
	}
	p.mu.Unlock()
	c.Close()
}

// probe diz se a conexão ainda responde a um keepalive dentro de probeTimeout.
func probe(c *ssh.Client, timeout time.Duration) bool {
	ch := make(chan error, 1)
	go func() {
		_, _, err := c.SendRequest("keepalive@openssh.com", true, nil)
		ch <- err
	}()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case err := <-ch:
		return err == nil
	case <-timer.C:
		return false
	}
}

// probeAsync verifica c em segundo plano e a derruba se não responder.
func (p *Pool) probeAsync(alias string, c *ssh.Client) {
	go func() {
		if !probe(c, probeTimeout) {
			p.drop(alias, c)
		}
	}()
}

// isChannelRefusal diz se o servidor, vivo, recusou o canal (ex.: MaxSessions).
// Essas falhas nunca derrubam a conexão.
func isChannelRefusal(err error) bool {
	var ooe *ssh.OpenChannelError
	return errors.As(err, &ooe)
}

// session abre uma sessão de controle no alias. Conexão ociosa há muito tempo é sondada
// antes de ser reusada (checkIdle). Se a conexão falhar ao abrir sessão e o keepalive também
// falhar, ela é descartada e reaberta uma vez. Se ctx terminar antes, volta ctx.Err().
func (p *Pool) session(ctx context.Context, alias string) (*ssh.Client, *ssh.Session, error) {
	c, idle, err := p.client(ctx, alias)
	if err != nil {
		return nil, nil, err
	}
	if idle {
		if c, err = p.checkIdle(ctx, alias, c); err != nil {
			return nil, nil, err
		}
	}
	s, err := p.newSessionOn(ctx, alias, c)
	if err == nil {
		return c, s, nil
	}
	if ctx.Err() != nil {
		return nil, nil, ctx.Err()
	}
	if isChannelRefusal(err) || probe(c, probeTimeout) {
		return nil, nil, err
	}
	p.drop(alias, c)
	c, _, err = p.client(ctx, alias)
	if err != nil {
		return nil, nil, err
	}
	s, err = p.newSessionOn(ctx, alias, c)
	if err != nil {
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		if isChannelRefusal(err) {
			return nil, nil, err
		}
		return nil, nil, fmt.Errorf("canal SSH: %w", err)
	}
	return c, s, nil
}

// checkIdle sonda uma conexão ociosa antes de reusá-la. Sem resposta em idleProbeTimeout, ela
// cai e uma nova é discada. Se ctx expirar antes, volta ctx.Err() e a conexão é verificada em
// segundo plano (probeAsync).
func (p *Pool) checkIdle(ctx context.Context, alias string, c *ssh.Client) (*ssh.Client, error) {
	ch := make(chan bool, 1)
	go func() { ch <- probe(c, idleProbeTimeout) }()
	select {
	case alive := <-ch:
		if alive {
			return c, nil
		}
		p.drop(alias, c)
		nc, _, err := p.client(ctx, alias)
		return nc, err
	case <-ctx.Done():
		p.probeAsync(alias, c)
		return nil, ctx.Err()
	}
}

// newSessionOn chama NewSession com o ctx vigiando. Se o ctx expirar antes, a sessão
// tardia é fechada em segundo plano e a conexão é verificada pelo keepalive.
func (p *Pool) newSessionOn(ctx context.Context, alias string, c *ssh.Client) (*ssh.Session, error) {
	type result struct {
		s   *ssh.Session
		err error
	}
	ch := make(chan result, 1)
	go func() {
		s, err := c.NewSession()
		ch <- result{s, err}
	}()
	select {
	case r := <-ch:
		return r.s, r.err
	case <-ctx.Done():
		go func() {
			if r := <-ch; r.s != nil {
				r.s.Close()
			}
		}()
		p.probeAsync(alias, c)
		return nil, ctx.Err()
	}
}

// watch chama onDone se ctx terminar antes de stop. stop espera a vigia sair e
// diz se onDone rodou.
func watch(ctx context.Context, onDone func()) (stop func() bool) {
	done := make(chan struct{})
	exited := make(chan struct{})
	fired := false
	go func() {
		defer close(exited)
		select {
		case <-ctx.Done():
			fired = true
			onDone()
		case <-done:
		}
	}()
	return func() bool {
		close(done)
		<-exited
		return fired
	}
}

// dedicated abre uma conexão própria para um terminal. Não passa pelo pool, fora de
// qualquer lock, para que um terminal nunca compartilhe nem derrube a conexão de controle.
func (p *Pool) dedicated(ctx context.Context, alias string) (*ssh.Client, error) {
	p.mu.Lock()
	closed := p.closed
	p.mu.Unlock()
	if closed {
		return nil, errPoolClosed
	}
	t, err := p.resolve(alias)
	if err != nil {
		return nil, err
	}
	return p.d.Dial(ctx, t)
}

// Attach abre um PTY xterm-256color numa conexão própria e inicia cmd (ou o shell, se
// cmd for vazio). A conexão é do stream: Close a fecha. O ctx vale só para montar o
// stream; se expirar durante a montagem, a conexão própria fecha e volta ctx.Err().
func (p *Pool) Attach(ctx context.Context, alias, cmd string, cols, rows int) (Stream, error) {
	c, err := p.dedicated(ctx, alias)
	if err != nil {
		return nil, err
	}
	var s *ssh.Session
	var stdin io.WriteCloser
	var stdout io.Reader
	stop := watch(ctx, func() { c.Close() })
	err = func() error {
		var err error
		if s, err = c.NewSession(); err != nil {
			return err
		}
		if stdin, err = s.StdinPipe(); err != nil {
			return err
		}
		if stdout, err = s.StdoutPipe(); err != nil {
			return err
		}
		modes := ssh.TerminalModes{
			ssh.ECHO:          1,
			ssh.TTY_OP_ISPEED: 14400,
			ssh.TTY_OP_OSPEED: 14400,
		}
		if err := s.RequestPty("xterm-256color", rows, cols, modes); err != nil {
			return err
		}
		if cmd == "" {
			return s.Shell()
		}
		return s.Start(cmd)
	}()
	fired := stop()
	if err != nil || fired {
		if s != nil {
			s.Close()
		}
		c.Close()
		if fired {
			return nil, ctx.Err()
		}
		return nil, err
	}
	return &sshStream{s: s, stdin: stdin, stdout: stdout, c: c, stopKA: startKeepalive(c)}, nil
}

// startKeepalive verifica a conexão de um terminal a cada streamKeepaliveInterval. Três
// sondas seguidas sem resposta (em streamKeepaliveTimeout cada) fecham a conexão: leituras
// e Wait voltam com erro. Devolve a função que para a verificação (idempotente).
func startKeepalive(c *ssh.Client) (stop func()) {
	return watchKeepalive(streamKeepaliveInterval, streamKeepaliveTimeout,
		func(timeout time.Duration) bool { return probe(c, timeout) },
		func() { c.Close() })
}

// watchKeepalive chama probeFn a cada interval. Depois de keepaliveMisses respostas perdidas
// seguidas, chama onDead e para. Uma resposta zera a contagem. Devolve a função que para
// (idempotente).
func watchKeepalive(interval, timeout time.Duration, probeFn func(time.Duration) bool, onDead func()) (stop func()) {
	done := make(chan struct{})
	var once sync.Once
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		misses := 0
		for {
			select {
			case <-done:
				return
			case <-t.C:
				if probeFn(timeout) {
					misses = 0
					continue
				}
				misses++
				if misses >= keepaliveMisses {
					onDead()
					return
				}
			}
		}
	}()
	return func() { once.Do(func() { close(done) }) }
}
