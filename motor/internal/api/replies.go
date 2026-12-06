package api

import (
	"bytes"
	"sync"
	"time"
)

// Ao anexar, o tmux pergunta ao terminal de fora quem ele é e que cores tem (DA1, DA2, XTVERSION, OSC 10 e 11),
// e a tela (xterm.js) responde como se fosse digitação. O tmux só trata a resposta como resposta durante um
// prazo: depois dele, ou se a resposta vem duas vezes, ele a entrega ao programa da tarefa como texto digitado,
// e o campo do agente ganha "[?1;2c[>0;276;0c". Medido em 05/12/2026 com o tmux 3.4: resposta até 4,5 s depois
// da consulta é aceita, a partir de 5,5 s vira texto; uma página parada por 8 s logo depois de anexar (aba ou
// aplicativo suspenso, rede do celular presa) reproduz o defeito. replyGuard fica entre a tela e o tmux e só
// deixa passar a resposta que ainda está no prazo, uma por consulta.

// replyWindow é até quando, depois de a consulta do tmux passar pelo motor, a resposta da tela ainda segue para
// o tmux. O tmux aceita até perto de 5 s (medido: 4,5 s sim, 5,5 s não); 3 s deixa 1,5 s de folga para o caminho
// do motor até a máquina. Resposta descartada não faz falta: o tmux segue sem saber as cores do terminal de fora.
const replyWindow = 3 * time.Second

// Tipos de resposta, um por consulta.
const (
	replyKindDA1 = iota
	replyKindDA2
	replyKindVersion
	replyKindFg
	replyKindBg
	replyKinds
)

// queryMarks é como cada consulta aparece na saída do tmux para o terminal de fora.
var queryMarks = [replyKinds][]byte{
	replyKindDA1:     []byte("\x1b[c"),
	replyKindDA2:     []byte("\x1b[>c"),
	replyKindVersion: []byte("\x1b[>q"),
	replyKindFg:      []byte("\x1b]10;?"),
	replyKindBg:      []byte("\x1b]11;?"),
}

// queryTail é quantos bytes do fim de uma leitura ficam guardados para achar a consulta partida entre duas
// leituras: a maior marca menos um byte.
const queryTail = 5

// replyGuard guarda, por tipo, quando a última consulta passou e ainda espera resposta.
type replyGuard struct {
	mu    sync.Mutex
	now   func() time.Time
	asked [replyKinds]time.Time // zero: nenhuma consulta esperando resposta
	tail  []byte                // fim da leitura anterior da saída
}

func newReplyGuard(now func() time.Time) *replyGuard { return &replyGuard{now: now} }

// sawOutput olha um pedaço da saída do tmux, antes de ele ir para a tela, e anota as consultas que passaram.
func (g *replyGuard) sawOutput(chunk []byte) {
	// Toda consulta começa com ESC: sem ESC no pedaço nem resto guardado, não há o que procurar.
	g.mu.Lock()
	defer g.mu.Unlock()
	if len(g.tail) == 0 && bytes.IndexByte(chunk, 0x1b) < 0 {
		return
	}
	hay := chunk
	if len(g.tail) > 0 {
		hay = append(append(make([]byte, 0, len(g.tail)+len(chunk)), g.tail...), chunk...)
	}
	for kind, mark := range queryMarks {
		if bytes.Contains(hay, mark) {
			g.asked[kind] = g.now()
		}
	}
	// Guarda só o começo de uma consulta que ficou pela metade: do último ESC até o fim, se for o início (e não
	// o todo) de alguma marca. Uma consulta inteira já foi anotada e não pode contar de novo na próxima leitura.
	g.tail = g.tail[:0]
	if i := bytes.LastIndexByte(hay, 0x1b); i >= 0 && len(hay)-i <= queryTail {
		rest := hay[i:]
		for _, mark := range queryMarks {
			if len(rest) < len(mark) && bytes.HasPrefix(mark, rest) {
				g.tail = append(g.tail, rest...)
				break
			}
		}
	}
}

// filter recebe uma mensagem da tela e devolve o que segue para o tmux. Só mexe em mensagem feita inteira de
// respostas de terminal (o xterm.js manda cada resposta numa mensagem só dela): dessas, passam as que têm
// consulta esperando e dentro do prazo. Digitação, colagem e mouse voltam como vieram.
func (g *replyGuard) filter(data []byte) []byte {
	if len(data) < 3 || data[0] != 0x1b {
		return data
	}
	type span struct{ kind, end int }
	var spans []span
	for at := 0; at < len(data); {
		kind, n := parseReply(data[at:])
		if n == 0 {
			return data // não é só resposta: não é com este filtro
		}
		at += n
		spans = append(spans, span{kind, at})
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	var out []byte
	start := 0
	for _, s := range spans {
		asked := g.asked[s.kind]
		if !asked.IsZero() && now.Sub(asked) <= replyWindow {
			out = append(out, data[start:s.end]...)
		}
		g.asked[s.kind] = time.Time{} // respondida, ou fora do prazo: a próxima deste tipo não passa
		start = s.end
	}
	return out
}

// parseReply lê uma resposta de terminal no começo de b e devolve o tipo e o tamanho; tamanho 0 se b não começa
// com uma resposta inteira. Formatos (xterm.js 6.0.0, medidos): DA1 "ESC [ ? 1 ; 2 c", DA2 "ESC [ > 0 ; 276 ; 0 c",
// cores "ESC ] 10 ; rgb:… ESC \" (ou BEL no fim) e XTVERSION "ESC P > | … ESC \".
func parseReply(b []byte) (kind, n int) {
	if len(b) < 3 || b[0] != 0x1b {
		return 0, 0
	}
	switch b[1] {
	case '[':
		switch b[2] {
		case '?':
			kind = replyKindDA1
		case '>':
			kind = replyKindDA2
		default:
			return 0, 0
		}
		for i := 3; i < len(b); i++ {
			switch c := b[i]; {
			case c == 'c':
				return kind, i + 1
			case c != ';' && (c < '0' || c > '9'):
				return 0, 0
			}
		}
	case ']':
		switch {
		case bytes.HasPrefix(b[2:], []byte("10;")):
			kind = replyKindFg
		case bytes.HasPrefix(b[2:], []byte("11;")):
			kind = replyKindBg
		default:
			return 0, 0
		}
		if !bytes.HasPrefix(b[5:], []byte("rgb:")) {
			return 0, 0
		}
		for i := 9; i < len(b); i++ {
			switch c := b[i]; {
			case c == 0x07:
				return kind, i + 1
			case c == 0x1b:
				if i+1 < len(b) && b[i+1] == '\\' {
					return kind, i + 2
				}
				return 0, 0
			case c != '/' && !isHex(c):
				return 0, 0
			}
		}
	case 'P':
		if !bytes.HasPrefix(b[2:], []byte(">|")) {
			return 0, 0
		}
		for i := 4; i < len(b); i++ {
			switch c := b[i]; {
			case c == 0x1b:
				if i+1 < len(b) && b[i+1] == '\\' {
					return replyKindVersion, i + 2
				}
				return 0, 0
			case c < 0x20 || c == 0x7f:
				return 0, 0
			}
		}
	}
	return 0, 0
}

func isHex(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}
