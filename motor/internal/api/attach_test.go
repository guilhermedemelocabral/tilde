package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"pier/internal/hosts"
	"pier/internal/sessions"
)

// fakeStream é um hosts.Stream sem máquina por trás. A saída vem de play ou emit.
type fakeStream struct {
	pr        *io.PipeReader
	pw        *io.PipeWriter
	writes    chan []byte
	resizes   chan [2]int
	exit      chan struct{}
	code      int
	waitErr   error
	closeOnce sync.Once
	closed    chan struct{}
}

func newFakeStream() *fakeStream {
	pr, pw := io.Pipe()
	return &fakeStream{
		pr: pr, pw: pw,
		writes:  make(chan []byte, 100),
		resizes: make(chan [2]int, 10),
		exit:    make(chan struct{}),
		closed:  make(chan struct{}),
	}
}

func (f *fakeStream) Read(b []byte) (int, error) { return f.pr.Read(b) }

func (f *fakeStream) Write(b []byte) (int, error) {
	f.writes <- append([]byte(nil), b...)
	return len(b), nil
}

func (f *fakeStream) Resize(cols, rows int) error {
	f.resizes <- [2]int{cols, rows}
	return nil
}

func (f *fakeStream) Wait() (int, error) {
	select {
	case <-f.exit:
		return f.code, f.waitErr
	case <-f.closed:
		return -1, errors.New("stream fechado")
	}
}

func (f *fakeStream) Close() error {
	f.closeOnce.Do(func() {
		close(f.closed)
		f.pr.Close()
		f.pw.Close()
	})
	return nil
}

// play escreve out como saída do PTY, fecha a saída e termina o processo com code.
func (f *fakeStream) play(out []byte, code int, waitErr error) {
	go func() {
		if len(out) > 0 {
			_, _ = f.pw.Write(out)
		}
		f.pw.Close()
		f.code, f.waitErr = code, waitErr
		close(f.exit)
	}()
}

// attachServer monta o servidor de teste com Deps.Attach = fn e devolve a URL do WebSocket.
func attachServer(t *testing.T, fn func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error)) (*env, string) {
	t.Helper()
	e := newEnv(t)
	e.h = New(Deps{Store: e.st, Sessions: e.sess, Attach: fn})
	srv := httptest.NewServer(e.h)
	t.Cleanup(srv.Close)
	return e, "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/workspaces/w1/sessions/00000001/attach"
}

// dialAttach abre o WebSocket com o protocolo ["pier", token], como a tela faz.
func dialAttach(t *testing.T, url, token string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	c, resp, err := websocket.Dial(ctx, url+"?cols=120&rows=40", &websocket.DialOptions{
		Subprotocols: []string{"pier", token},
	})
	if c != nil {
		c.SetReadLimit(1 << 20)
		t.Cleanup(func() { c.CloseNow() })
	}
	return c, resp, err
}

func readMsg(t *testing.T, c *websocket.Conn) (websocket.MessageType, []byte) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	typ, data, err := c.Read(ctx)
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	return typ, data
}

// readUntilText junta os frames binários até o primeiro frame de texto, que devolve decodificado.
func readUntilText(t *testing.T, c *websocket.Conn) ([]byte, map[string]any) {
	t.Helper()
	var bin []byte
	for {
		typ, data := readMsg(t, c)
		if typ == websocket.MessageText {
			var m map[string]any
			if err := json.Unmarshal(data, &m); err != nil {
				t.Fatalf("frame de texto inválido: %v (%s)", err, data)
			}
			return bin, m
		}
		bin = append(bin, data...)
	}
}

func writeMsg(t *testing.T, c *websocket.Conn, typ websocket.MessageType, data []byte) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := c.Write(ctx, typ, data); err != nil {
		t.Fatalf("Write: %v", err)
	}
}

func TestAttachRejectsBadToken(t *testing.T) {
	calls := 0
	_, url := attachServer(t, func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
		calls++
		return newFakeStream(), nil
	})
	_, resp, err := dialAttach(t, url, "token-errado")
	if err == nil {
		t.Fatal("handshake com token inválido deveria falhar")
	}
	if resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("resposta = %v, quer 401", resp)
	}
	if calls != 0 {
		t.Fatalf("Attach foi chamado %d vezes com token inválido", calls)
	}
}

func TestAttachEchoAndResize(t *testing.T) {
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
	if c.Subprotocol() != "pier" {
		t.Fatalf("subprotocolo = %q, quer pier", c.Subprotocol())
	}
	f := <-streams

	writeMsg(t, c, websocket.MessageBinary, []byte("echo hi\n"))
	select {
	case got := <-f.writes:
		if string(got) != "echo hi\n" {
			t.Fatalf("stdin = %q", got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("entrada não chegou ao stream")
	}

	go func() { _, _ = f.pw.Write([]byte("hi")) }()
	typ, data := readMsg(t, c)
	if typ != websocket.MessageBinary || string(data) != "hi" {
		t.Fatalf("saída = %v %q, quer binário \"hi\"", typ, data)
	}

	writeMsg(t, c, websocket.MessageText, []byte(`{"type":"resize","cols":100,"rows":30}`))
	select {
	case got := <-f.resizes:
		if got != [2]int{100, 30} {
			t.Fatalf("Resize = %v, quer [100 30]", got)
		}
	case <-time.After(100 * time.Millisecond):
		t.Fatal("resize não chegou a Resize em 100 ms")
	}
}

func TestAttachPingAndUnknownTypes(t *testing.T) {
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
	<-streams
	writeMsg(t, c, websocket.MessageText, []byte(`{"type":"tipo-desconhecido"}`))
	writeMsg(t, c, websocket.MessageText, []byte(`{"type":"ping"}`))
	_, pong := readUntilText(t, c)
	if pong["type"] != "pong" {
		t.Fatalf("resposta = %v, quer pong", pong)
	}
}

func TestAttachExitFrame(t *testing.T) {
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
	(<-streams).play(nil, 0, nil)

	_, msg := readUntilText(t, c)
	if msg["type"] != "exit" || msg["code"] != float64(0) {
		t.Fatalf("frame = %v, quer exit 0", msg)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _, err = c.Read(ctx)
	if websocket.CloseStatus(err) != websocket.StatusNormalClosure {
		t.Fatalf("depois do exit, Read = %v, quer fechamento normal", err)
	}
}

func TestAttachSessionGone(t *testing.T) {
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
	(<-streams).play([]byte("can't find session: pier-x\n"), 1, nil)

	bin, msg := readUntilText(t, c)
	if !bytes.Contains(bin, []byte("can't find session")) {
		t.Fatalf("saída do tmux não chegou à tela: %q", bin)
	}
	if msg["type"] != "error" || msg["code"] != "session_gone" {
		t.Fatalf("frame = %v, quer error session_gone", msg)
	}
}

func TestAttachHostOfflineFrame(t *testing.T) {
	e, url := attachServer(t, func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
		return nil, errors.New("host fora do ar")
	})
	c, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	_, msg := readUntilText(t, c)
	if msg["type"] != "error" || msg["code"] != "host_offline" {
		t.Fatalf("frame = %v, quer error host_offline", msg)
	}
}

func TestAttach500KB(t *testing.T) {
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
	want := make([]byte, 512000)
	for i := range want {
		want[i] = byte(i % 251)
	}
	(<-streams).play(want, 0, nil)

	got, msg := readUntilText(t, c)
	if msg["type"] != "exit" {
		t.Fatalf("frame = %v, quer exit", msg)
	}
	if len(got) != len(want) || !bytes.Equal(got, want) {
		t.Fatalf("recebeu %d bytes, quer %d, ou fora de ordem", len(got), len(want))
	}
}

func TestAttachBadQueryIs400(t *testing.T) {
	e := newEnv(t)
	base := "/api/workspaces/w1/sessions/00000001/attach"
	for _, q := range []string{"", "?cols=120", "?cols=0&rows=40", "?cols=120&rows=1001", "?cols=abc&rows=40", "?cols=120&rows=-3"} {
		wantError(t, e.call("GET", base+q, ""), 400, "invalid")
	}
}

func TestAttachUnknownSessionIs404(t *testing.T) {
	e := newEnv(t)
	e.sess.attachErr = sessions.ErrNotFound
	wantError(t, e.call("GET", "/api/workspaces/w1/sessions/00000001/attach?cols=120&rows=40", ""), 404, "not_found")
}

func TestAttachIgnoreSizeQuery(t *testing.T) {
	e, url := attachServer(t, func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
		return newFakeStream(), nil
	})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, url+"?cols=120&rows=40&ignoreSize=1", &websocket.DialOptions{
		Subprotocols: []string{"pier", e.tok},
	})
	if err != nil {
		t.Fatalf("Dial ignoreSize=1: %v", err)
	}
	c.CloseNow()
	if !e.sess.attachIgnore {
		t.Fatal("ignoreSize=1 não chegou a Sessions.Attach")
	}

	c, _, err = dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("Dial sem ignoreSize: %v", err)
	}
	c.CloseNow()
	if e.sess.attachIgnore {
		t.Fatal("sem ignoreSize, Sessions.Attach recebeu true")
	}
}

func TestAttachIgnoreSizeBadValue(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.raw("GET", "/api/workspaces/w1/sessions/00000001/attach?cols=120&rows=40&ignoreSize=yes",
		map[string]string{"Authorization": "Bearer " + e.tok}), 400, "invalid")
}

func TestAttachMaxAttaches(t *testing.T) {
	e := newEnv(t)
	stream1 := newFakeStream()
	defer stream1.Close()
	attached := 0
	e.h = New(Deps{
		Store:       e.st,
		Sessions:    e.sess,
		MaxAttaches: 1,
		Attach: func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
			attached++
			if attached == 1 {
				return stream1, nil
			}
			return newFakeStream(), nil
		},
	})
	srv := httptest.NewServer(e.h)
	t.Cleanup(srv.Close)
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/workspaces/w1/sessions/00000001/attach"

	c1, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("1ª conexão falhou: %v", err)
	}
	_, resp, err := dialAttach(t, url, e.tok)
	if err == nil {
		t.Fatal("2ª conexão simultânea deveria ter sido recusada")
	}
	if resp == nil || resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("2ª conexão status = %v, quer 503", resp)
	}
	if attached != 1 {
		t.Fatalf("Attach chamado %d vezes, quer 1", attached)
	}
	// Fecha a 1ª conexão e aguarda liberação do slot.
	c1.CloseNow()
	stream1.play(nil, 0, nil)
	var c2 *websocket.Conn
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		c2, _, err = dialAttach(t, url, e.tok)
		if err == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err != nil {
		t.Fatalf("após fechar a 1ª conexão, nova conexão falhou: %v", err)
	}
	c2.CloseNow()
}

func TestAttachResizeIgnoresAboveMaxDim(t *testing.T) {
	st := newFakeStream()
	defer st.Close()
	e, url := attachServer(t, func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
		return st, nil
	})
	c, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	defer c.CloseNow()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := c.Write(ctx, websocket.MessageText, []byte(`{"type":"resize","cols":1001,"rows":40}`)); err != nil {
		t.Fatal(err)
	}
	if err := c.Write(ctx, websocket.MessageText, []byte(`{"type":"resize","cols":100,"rows":40}`)); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-st.resizes:
		if got != [2]int{100, 40} {
			t.Fatalf("resize = %v, quer [100 40]", got)
		}
	case <-ctx.Done():
		t.Fatal("resize válido não chegou")
	}
}

func TestAttachExternalBadNameAndDims(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.call("GET", "/api/aliases/ryzen/tmux/pier-abc/attach?cols=80&rows=24", ""), 400, "invalid")
	wantError(t, e.call("GET", "/api/aliases/ryzen/tmux/-flag/attach?cols=80&rows=24", ""), 400, "invalid")
	wantError(t, e.call("GET", "/api/aliases/ryzen/tmux/dev/attach?cols=0&rows=24", ""), 400, "invalid")
}

func TestAttachExternalUnknownAliasIs404(t *testing.T) {
	e := newEnv(t)
	e.sess.attachExtErr = sessions.ErrNotFound
	wantError(t, e.call("GET", "/api/aliases/naoexiste/tmux/dev/attach?cols=80&rows=24", ""), 404, "not_found")
}

func TestAttachExternalMaxAttaches(t *testing.T) {
	e := newEnv(t)
	stream1 := newFakeStream()
	defer stream1.Close()
	attached := 0
	e.h = New(Deps{
		Store:       e.st,
		Sessions:    e.sess,
		MaxAttaches: 1,
		Attach: func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
			attached++
			if attached == 1 {
				return stream1, nil
			}
			return newFakeStream(), nil
		},
	})
	srv := httptest.NewServer(e.h)
	t.Cleanup(srv.Close)
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/aliases/ryzen/tmux/dev/attach"

	c1, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("1ª conexão falhou: %v", err)
	}
	defer c1.CloseNow()
	_, resp, err := dialAttach(t, url, e.tok)
	if err == nil {
		t.Fatal("2ª conexão simultânea deveria ter sido recusada")
	}
	if resp == nil || resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("2ª conexão status = %v, quer 503", resp)
	}
}

func TestAttachExternalEndToEnd(t *testing.T) {
	st := newFakeStream()
	defer st.Close()
	var gotAlias, gotCmd string
	e := newEnv(t)
	e.h = New(Deps{
		Store:    e.st,
		Sessions: e.sess,
		Attach: func(ctx context.Context, alias, cmd string, cols, rows int) (hosts.Stream, error) {
			gotAlias, gotCmd = alias, cmd
			return st, nil
		},
	})
	srv := httptest.NewServer(e.h)
	t.Cleanup(srv.Close)
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/aliases/ryzen/tmux/work_1/attach"

	c, _, err := dialAttach(t, url, e.tok)
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	defer c.CloseNow()

	st.play([]byte("oi-ext"), 0, nil)
	typ, data := readMsg(t, c)
	if typ != websocket.MessageBinary || string(data) != "oi-ext" {
		t.Fatalf("mensagem = (%v, %q), quer binário \"oi-ext\"", typ, data)
	}
	if gotAlias != "ryzen" || gotCmd != `exec tmux -u attach-session -t '=work_1'` {
		t.Fatalf("Attach recebeu (%q, %q)", gotAlias, gotCmd)
	}
	if e.sess.attachExtAlias != "ryzen" || e.sess.attachExtName != "work_1" {
		t.Fatalf("Sessions.AttachExternal recebeu (%q, %q)", e.sess.attachExtAlias, e.sess.attachExtName)
	}
}
