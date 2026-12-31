package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"pier/internal/hosts"
	"pier/internal/tmux"
)

const (
	attachReadSize   = 32 << 10         // bytes por leitura do stream
	attachChanSize   = 64               // leituras em voo; cheio bloqueia a leitura (contrapressão)
	attachWriteWait  = 10 * time.Second // tempo máximo de cada escrita no WebSocket
	attachReadLimit  = 1 << 20          // maior mensagem aceita do cliente
	attachGoneWindow = 2 * time.Second  // saída inicial que conta para detectar sessão ausente
	attachHeadMax    = 4 << 10          // bytes guardados da saída inicial
	attachWaitExit   = 5 * time.Second  // espera do código de saída depois do fim da saída
	minTermDim       = 1                // menor dimensão aceita para cols/rows
	maxTermDim       = 1000             // maior dimensão aceita para cols/rows
)

// goneMarkers são os textos que o tmux escreve, no PTY, quando a sessão não existe.
var goneMarkers = []string{"can't find session", "no server running", "error connecting to"}

// clientMsg é um frame de texto que o cliente manda.
type clientMsg struct {
	Type string `json:"type"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
}

// Frames de texto do servidor.
type exitMsg struct {
	Type string `json:"type"`
	Code int    `json:"code"`
}

type errorMsg struct {
	Type    string `json:"type"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

type waitRes struct {
	code int
	err  error
}

// wsWriter serializa as escritas no WebSocket e limita cada uma pelo tempo de escrita.
type wsWriter struct {
	mu   sync.Mutex
	conn *websocket.Conn
}

func (w *wsWriter) write(ctx context.Context, typ websocket.MessageType, data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	wctx, cancel := context.WithTimeout(ctx, attachWriteWait)
	defer cancel()
	return w.conn.Write(wctx, typ, data)
}

func (w *wsWriter) json(ctx context.Context, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return w.write(ctx, websocket.MessageText, b)
}

// parseDim lê cols ou rows da query: inteiro de minTermDim a maxTermDim.
func parseDim(s string) (int, error) {
	n, err := strconv.Atoi(s)
	if err != nil || n < minTermDim || n > maxTermDim {
		return 0, errors.New("dimensão inválida")
	}
	return n, nil
}

// parseIgnoreSize lê ignoreSize da query: vazio ou "0" é false, "1" é true, o resto é erro.
func parseIgnoreSize(s string) (bool, error) {
	switch s {
	case "", "0":
		return false, nil
	case "1":
		return true, nil
	}
	return false, errors.New("ignoreSize deve ser 0 ou 1")
}

// sessionGone diz se um texto da saída (ou de um erro) é o aviso de sessão ausente do tmux.
func sessionGone(text string) bool {
	for _, m := range goneMarkers {
		if strings.Contains(text, m) {
			return true
		}
	}
	return false
}

// attach abre o terminal de uma sessão por WebSocket: a saída do PTY vai como frames
// binários e a entrada volta do mesmo jeito. Erros que acontecem antes do upgrade
// (cols/rows, sessão) respondem HTTP; depois do upgrade, o erro vai como frame de texto.
func (s *server) attach(w http.ResponseWriter, r *http.Request) {
	wsID, sid := r.PathValue("id"), r.PathValue("sid")
	cols, errC := parseDim(r.URL.Query().Get("cols"))
	rows, errR := parseDim(r.URL.Query().Get("rows"))
	if errC != nil || errR != nil {
		fail(w, badRequest("cols e rows precisam ser inteiros de 1 a 1000"))
		return
	}
	ignore, err := parseIgnoreSize(r.URL.Query().Get("ignoreSize"))
	if err != nil {
		fail(w, badRequest(err.Error()))
		return
	}
	alias, cmd, err := s.d.Sessions.Attach(r.Context(), wsID, sid, ignore)
	if err != nil {
		sessionFail(w, err)
		return
	}
	s.serveAttachStream(w, r, alias, cmd, cols, rows)
}

// attachExternal abre uma sessão tmux externa (socket padrão) por WebSocket.
func (s *server) attachExternal(w http.ResponseWriter, r *http.Request) {
	alias, session := r.PathValue("name"), r.PathValue("session")
	cols, errC := parseDim(r.URL.Query().Get("cols"))
	rows, errR := parseDim(r.URL.Query().Get("rows"))
	if errC != nil || errR != nil {
		fail(w, badRequest("cols e rows precisam ser inteiros de 1 a 1000"))
		return
	}
	if !tmux.ValidExternalName(session) {
		fail(w, badRequest("nome de sessão inválido"))
		return
	}
	resolvedAlias, cmd, err := s.d.Sessions.AttachExternal(r.Context(), alias, session)
	if err != nil {
		sessionFail(w, err)
		return
	}
	s.serveAttachStream(w, r, resolvedAlias, cmd, cols, rows)
}

// serveAttachStream adquire o semáforo de conexões, faz o upgrade WebSocket e liga o stream.
func (s *server) serveAttachStream(w http.ResponseWriter, r *http.Request, alias, cmd string, cols, rows int) {
	select {
	case s.attachSem <- struct{}{}:
		defer func() { <-s.attachSem }()
	default:
		writeErr(w, http.StatusServiceUnavailable, "unavailable", "limite de conexões de terminal atingido")
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols: []string{"pier"},
		// Navegadores não mandam cabeçalho Authorization num WebSocket, então o token vai
		// no subprotocolo e a checagem de Origin fica desligada. Sem Origin, um site
		// alheio não consegue abrir o terminal: não tem o token. A tela também é servida
		// de mais de uma origem.
		InsecureSkipVerify: true,
	})
	if err != nil {
		return // o próprio Accept já respondeu o erro do handshake
	}
	conn.SetReadLimit(attachReadLimit)
	defer conn.CloseNow()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	out := &wsWriter{conn: conn}

	stream, err := s.d.Attach(ctx, alias, cmd, cols, rows)
	if err != nil {
		_ = out.json(ctx, errorMsg{"error", "host_offline", "não foi possível abrir o terminal: " + err.Error()})
		_ = conn.Close(websocket.StatusNormalClosure, "")
		return
	}
	// Dono do stream: Close fecha a conexão SSH dedicada. A sessão tmux continua no servidor.
	defer stream.Close()

	// A resposta da tela às consultas do tmux só segue enquanto está no prazo (ver replies.go).
	guard := newReplyGuard(time.Now)
	go readClient(ctx, cancel, conn, out, stream, guard)
	bridgeOutput(ctx, out, stream, conn, guard)
}

// readClient lê o que o cliente manda: binário vai para o stream; texto trata resize e ping.
// Falha de leitura ou de escrita cancela o ctx, o que derruba o resto da conexão.
func readClient(ctx context.Context, cancel context.CancelFunc, conn *websocket.Conn, out *wsWriter, stream hosts.Stream, guard *replyGuard) {
	for {
		typ, data, err := conn.Read(ctx)
		if err != nil {
			cancel()
			return
		}
		switch typ {
		case websocket.MessageBinary:
			// Uma colagem grande vai em pedaços que não cortam caractere (ver inputChunk).
			for _, part := range splitInput(guard.filter(data), inputChunk) {
				if _, err := stream.Write(part); err != nil {
					cancel()
					return
				}
			}
		case websocket.MessageText:
			var m clientMsg
			if json.Unmarshal(data, &m) != nil {
				continue
			}
			switch m.Type {
			case "resize":
				if m.Cols >= minTermDim && m.Cols <= maxTermDim && m.Rows >= minTermDim && m.Rows <= maxTermDim {
					_ = stream.Resize(m.Cols, m.Rows)
				}
			case "ping":
				if err := out.json(ctx, map[string]string{"type": "pong"}); err != nil {
					cancel()
					return
				}
			}
		}
	}
}

// bridgeOutput envia a saída do stream ao cliente, na ordem, e fecha com o desfecho do
// processo: exit, session_gone ou host_offline. Retorna quando o stream termina ou o
// cliente sai; quem chama fecha o stream.
func bridgeOutput(ctx context.Context, out *wsWriter, stream hosts.Stream, conn *websocket.Conn, guard *replyGuard) {
	start := time.Now()
	pump := make(chan []byte, attachChanSize)
	var head bytes.Buffer // saída dos primeiros attachGoneWindow, para detectar sessão ausente

	go func() {
		defer close(pump)
		buf := make([]byte, attachReadSize)
		for {
			n, err := stream.Read(buf)
			if n > 0 {
				chunk := append([]byte(nil), buf[:n]...)
				guard.sawOutput(chunk) // antes de ir para a tela: a resposta nunca chega antes da anotação
				if room := attachHeadMax - head.Len(); time.Since(start) < attachGoneWindow && room > 0 {
					head.Write(chunk[:min(room, len(chunk))])
				}
				select {
				case pump <- chunk:
				case <-ctx.Done():
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()

	waitCh := make(chan waitRes, 1)
	go func() {
		code, err := stream.Wait()
		waitCh <- waitRes{code, err}
	}()

	for {
		select {
		case <-ctx.Done():
			return
		case chunk, ok := <-pump:
			if !ok {
				finish(ctx, out, waitCh, start, head.String())
				_ = conn.Close(websocket.StatusNormalClosure, "")
				return
			}
			if err := out.write(ctx, websocket.MessageBinary, chunk); err != nil {
				return
			}
		}
	}
}

// finish espera o código de saída e manda o frame final.
func finish(ctx context.Context, out *wsWriter, waitCh <-chan waitRes, start time.Time, head string) {
	var res waitRes
	select {
	case res = <-waitCh:
	case <-time.After(attachWaitExit):
		res = waitRes{-1, errors.New("tempo esgotado esperando o fim do processo")}
	}
	gone := (res.err != nil && sessionGone(res.err.Error())) ||
		(res.code != 0 && time.Since(start) < attachGoneWindow && sessionGone(head))
	switch {
	case gone:
		_ = out.json(ctx, errorMsg{"error", "session_gone", "a tarefa não existe mais nesta máquina"})
	case res.err != nil:
		_ = out.json(ctx, errorMsg{"error", "host_offline", "conexão com a máquina caiu: " + res.err.Error()})
	default:
		_ = out.json(ctx, exitMsg{"exit", res.code})
	}
}
