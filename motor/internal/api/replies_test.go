package api

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/coder/websocket"

	"pier/internal/hosts"
)

// O que o tmux 3.4 manda ao anexar e o que o xterm.js 6.0.0 responde (medido em 05/12, evidencia
// f1/21-respostas-do-terminal.txt).
const (
	tmuxQueries = "\x1b[c\x1b[>c\x1b[>q\x1b]10;?\x1b\\\x1b]11;?\x1b\\"
	replyDA1    = "\x1b[?1;2c"
	replyDA2    = "\x1b[>0;276;0c"
	replyFg     = "\x1b]10;rgb:c9c9/cccc/d1d1\x1b\\"
	replyBg     = "\x1b]11;rgb:1616/1818/1b1b\x1b\\"
	replyVer    = "\x1bP>|xterm.js(6.0.0)\x1b\\"
)

// fakeClock é um relógio que o teste adianta.
type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time          { return c.t }
func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newTestGuard() (*replyGuard, *fakeClock) {
	c := &fakeClock{t: time.Unix(1_800_000_000, 0)}
	return newReplyGuard(c.now), c
}

func TestReplyGuardPassesRepliesInTime(t *testing.T) {
	g, clock := newTestGuard()
	g.sawOutput([]byte(tmuxQueries))
	clock.advance(1200 * time.Millisecond)
	for _, r := range []string{replyDA1, replyDA2, replyFg, replyBg} {
		if got := g.filter([]byte(r)); string(got) != r {
			t.Fatalf("resposta no prazo %q virou %q", r, got)
		}
	}
}

// A página ficou parada (ou a rede segurou a resposta) além do prazo do tmux: a resposta chegaria ao programa
// como texto digitado ("[?1;2c[>0;276;0c" no campo do agente). Medido em 05/12, evidencia
// f1/23-resposta-atrasada-p1.txt e f1/24-prazo-do-tmux.txt.
func TestReplyGuardDropsLateReplies(t *testing.T) {
	g, clock := newTestGuard()
	g.sawOutput([]byte(tmuxQueries))
	clock.advance(replyWindow + time.Millisecond)
	for _, r := range []string{replyDA1, replyDA2, replyFg, replyBg, replyVer, replyDA1 + replyDA2 + replyVer} {
		if got := g.filter([]byte(r)); len(got) != 0 {
			t.Fatalf("resposta atrasada %q passou: %q", r, got)
		}
	}
}

// Cada consulta aceita uma resposta: a segunda, mesmo no prazo, o tmux entrega ao programa (medido).
func TestReplyGuardDropsSecondReply(t *testing.T) {
	g, clock := newTestGuard()
	g.sawOutput([]byte(tmuxQueries))
	clock.advance(300 * time.Millisecond)
	both := replyDA1 + replyDA2
	if got := g.filter([]byte(both)); string(got) != both {
		t.Fatalf("primeira resposta virou %q", got)
	}
	if got := g.filter([]byte(both)); len(got) != 0 {
		t.Fatalf("segunda resposta passou: %q", got)
	}
}

func TestReplyGuardDropsReplyNobodyAskedFor(t *testing.T) {
	g, _ := newTestGuard()
	g.sawOutput([]byte("usuario@maquina:~$ "))
	if got := g.filter([]byte(replyDA1)); len(got) != 0 {
		t.Fatalf("resposta sem consulta passou: %q", got)
	}
}

// Uma mensagem que mistura respostas dentro e fora do prazo: passam só as de dentro.
func TestReplyGuardKeepsOnlyTheRepliesInTime(t *testing.T) {
	g, clock := newTestGuard()
	g.sawOutput([]byte("\x1b[c"))
	clock.advance(replyWindow + time.Second)
	g.sawOutput([]byte("\x1b]11;?\x1b\\"))
	if got := g.filter([]byte(replyDA1 + replyBg)); string(got) != replyBg {
		t.Fatalf("passou %q, quer só a cor de fundo", got)
	}
}

// A consulta pode vir partida entre duas leituras da saída.
func TestReplyGuardSeesAQuerySplitAcrossReads(t *testing.T) {
	g, _ := newTestGuard()
	g.sawOutput([]byte("texto \x1b[>"))
	g.sawOutput([]byte("c mais texto"))
	if got := g.filter([]byte(replyDA2)); string(got) != replyDA2 {
		t.Fatalf("a resposta à consulta partida virou %q", got)
	}
}

// O que a pessoa digita, cola ou o mouse manda nunca é tocado, nem quando contém uma resposta no meio.
func TestReplyGuardLeavesEverythingElseAlone(t *testing.T) {
	g, clock := newTestGuard()
	g.sawOutput([]byte(tmuxQueries))
	clock.advance(time.Hour)
	inputs := []string{
		"ls -la\r",
		"\x1b",
		"\x1b[A",
		"\x1b[<64;10;5M",
		"\x1b[<0;21;11M\x1b[<0;21;11m",
		"\x1b[200~colado com " + replyDA1 + " no meio\x1b[201~",
		"texto " + replyDA1,
		replyDA1 + "x",
		"\x1b[?1;2", // resposta incompleta: não é uma resposta inteira
		"\x1b]52;c;YWJj\x07",
		"ação é útil",
	}
	for _, in := range inputs {
		if got := g.filter([]byte(in)); string(got) != in {
			t.Fatalf("entrada %q virou %q", in, got)
		}
	}
}

// Ponta a ponta: a resposta atrasada não chega ao terminal; a digitação seguinte chega.
func TestAttachDropsLateTerminalReplies(t *testing.T) {
	streams := make(chan *fakeStream, 1)
	e, url := attachServer(t, func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
		f := newFakeStream()
		streams <- f
		return f, nil
	})
	c, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	f := <-streams

	// Nenhuma consulta passou pela saída: uma resposta agora é fora de hora.
	writeMsg(t, c, websocket.MessageBinary, []byte(replyDA1))
	writeMsg(t, c, websocket.MessageBinary, []byte(replyDA2))
	writeMsg(t, c, websocket.MessageBinary, []byte("ok\r"))
	select {
	case got := <-f.writes:
		if string(got) != "ok\r" {
			t.Fatalf("o terminal recebeu %q, quer só \"ok\\r\"", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a digitação não chegou ao terminal")
	}

	// A consulta passa pela saída e a resposta vem logo: chega ao terminal.
	go func() { _, _ = f.pw.Write([]byte(tmuxQueries)) }()
	var seen []byte
	for !bytes.Contains(seen, []byte("\x1b]11;?")) {
		_, data := readMsg(t, c)
		seen = append(seen, data...)
	}
	writeMsg(t, c, websocket.MessageBinary, []byte(replyDA1))
	select {
	case got := <-f.writes:
		if string(got) != replyDA1 {
			t.Fatalf("o terminal recebeu %q, quer a resposta no prazo", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a resposta no prazo não chegou ao terminal")
	}
}
