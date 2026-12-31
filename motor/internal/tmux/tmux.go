// Package tmux monta comandos tmux isolados (socket "pier") e lê a lista de sessões.
// Não executa nada: quem executa é hosts.Runner.
package tmux

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"pier/internal/hosts"
)

// ErrNoTmux indica que o tmux não está instalado na máquina.
var ErrNoTmux = errors.New("tmux não instalado")

const prefix = "pier-"

// Shq envolve s em aspas simples para o shell POSIX.
func Shq(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// SessionName devolve o nome da sessão tmux de um id.
func SessionName(id string) string { return prefix + id }

// escapeFormat prepara um caminho para o -c do new-session, que o tmux expande como
// formato. Cada corrida de # vira o dobro, exceto quando é seguida de "[": o tmux
// copia essa corrida como marcador de estilo, então ela fica como está.
func escapeFormat(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); {
		if s[i] != '#' {
			b.WriteByte(s[i])
			i++
			continue
		}
		j := i
		for j < len(s) && s[j] == '#' {
			j++
		}
		run := s[i:j]
		if j < len(s) && s[j] == '[' {
			b.WriteString(run)
		} else {
			b.WriteString(strings.Repeat("#", 2*len(run)))
		}
		i = j
	}
	return b.String()
}

// target é o alvo exato da sessão: "=" faz o tmux casar o nome inteiro, sem prefixo.
func target(id string) string { return Shq("=" + SessionName(id)) }

// paneTarget é o alvo do painel ativo da sessão. Com "=" o tmux só acha o painel com os dois-pontos
// no fim ("=nome:"); "=nome" sozinho vale para sessão (attach, kill) e falha em send-keys (tmux 3.4).
func paneTarget(id string) string { return Shq("=" + SessionName(id) + ":") }

// serverOpts são as opções do servidor pier. Ficam antes do new-session: history-limit só
// vale para janelas criadas depois de ajustado, e o prefixo some antes de o cliente anexar.
// prefix None e prefix2 None tiram o Ctrl+B do tmux (ele chega aos programas); escape-time 10
// evita o atraso de 0,5 s do Esc. Não há unbind -a: ele falha ("table prefix doesn't exist")
// num servidor que já tem sessões e aborta o resto da cadeia, inclusive o new-session.
var serverOpts = ` \; set -g prefix None \; set -g prefix2 None` +
	` \; set -s escape-time 10 \; set -g status off \; set -g mouse on \; set -g history-limit 10000 \; set -g window-size latest` +
	mouseBinds + scrollBinds()

// scrollBinds acertam a rolagem do histórico (o modo de cópia do tmux, em que a roda do mouse e o arrasto do
// dedo entram). Medido em 05/12/2026 com o tmux 3.4 e o 3.5a:
//   - Com o histórico rolado, o que a pessoa digitava não chegava ao programa: a letra sumia, ou abria uma
//     pergunta do tmux ("goto line" com g, "search up" com Ctrl+R, "repeat" com Alt+1), e só o resto da frase
//     chegava ("echo ROLADO" virou "ROLADO"). Agora a tecla sai da rolagem e segue para o programa (send-keys
//     sem argumento manda a tecla que disparou). Any só pega a tecla que não tem atalho próprio na tabela
//     copy-mode, então cada tecla da tabela padrão é trocada uma a uma (scrollLeaveKeys). Any também pega evento
//     de mouse sem tecla própria (soltar o botão): mouse_x só tem valor em evento de mouse, e nesse caso a
//     rolagem fica como está. Seguem com o tmux: Ctrl+C e Esc (saem da rolagem), as setas, com ou sem Ctrl e
//     Alt, PageUp, PageDown, Home e End (rolam), e o mouse.
//   - Programa em tela cheia que não pediu mouse (agy, codex, less): a roda entrava num modo de rolagem sem nada
//     para rolar, e a tecla seguinte sumia. Agora a roda não faz nada ali (send-keys -M só entrega a quem pediu
//     mouse). Ela não vira seta: seta para cima troca o texto do campo de um agente.
//
// mode-keys emacs: as teclas acima são as da tabela copy-mode. Sem fixar, o tmux usa a tabela copy-mode-vi
// quando o EDITOR ou o VISUAL da máquina tem "vi" (manual do tmux, opção mode-keys).
const scrollLeave = ` 'send-keys -X cancel ; send-keys'` // sai da rolagem e manda a tecla ao programa

// scrollLeaveKeys são as teclas da tabela copy-mode padrão que saem da rolagem: a tabela inteira do tmux 3.4 e do
// 3.5a (`list-keys -T copy-mode` num servidor isolado; as duas têm as mesmas teclas, e o teste as lê de testdata),
// menos as que seguem com o tmux. Os nomes M-C-b e M-C-f são os do 3.4; o 3.5a os aceita e os mostra como C-M-b.
var scrollLeaveKeys = []string{
	"Space", ",", `\;`, "F", "N", "P", "R", "T", "X", "f", "g", "n", "q", "r", "t",
	"C-Space", "C-a", "C-b", "C-e", "C-f", "C-g", "C-k", "C-n", "C-p", "C-r", "C-s", "C-v", "C-w",
	"M-C-b", "M-C-f", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9",
	"M-<", "M->", "M-R", "M-b", "M-f", "M-m", "M-r", "M-v", "M-w", "M-x", "M-{", "M-}",
}

func scrollBinds() string {
	var b strings.Builder
	b.WriteString(` \; set -g mode-keys emacs` +
		` \; bind -T root WheelUpPane "if -F '#{||:#{pane_in_mode},#{||:#{mouse_any_flag},#{alternate_on}}}' 'send-keys -M' 'copy-mode -e'"`)
	for _, key := range scrollLeaveKeys {
		// O comando passa por um shell: a tecla com sinal que o shell lê (; < > { }) vai entre aspas simples.
		if strings.ContainsAny(key, `\;<>{}`) {
			key = Shq(key)
		}
		b.WriteString(` \; bind -T copy-mode ` + key + scrollLeave)
	}
	b.WriteString(` \; bind -T copy-mode Any "if -F '#{!=:#{mouse_x},}' 'select-pane -t =' 'send-keys -X cancel ; send-keys'"`)
	return b.String()
}

// set-clipboard fica no padrão do tmux (external) e não entra em serverOpts. Com external o tmux repassa à tela o
// que ele mesmo copia (o arrasto) e descarta o OSC 52 do programa da tarefa: a tecla de copiar de um programa
// responde "copied!" e nada é copiado (medido em 05/12/2026 no grok). Ligar "on" consertaria isso, mas no tmux
// 3.4 o mesmo "on" abre a leitura: medido em 05/12/2026 num servidor isolado, um programa do painel escreve
// "ESC ] 52 ; c ; ? BEL" e recebe em base64 o trecho automático mais recente do servidor, que é de todas as
// tarefas da máquina (o último arrasto, ou o último OSC 52 gravado por outro programa). Com external a mesma
// pergunta volta vazia: no 3.4 a mesma opção governa gravar e ler.

// mouseBinds trocam o que o tmux faz com o botão do meio e o direito. O padrão do tmux 3.4, com mouse on, é:
// botão do meio cola o último trecho copiado dentro do programa (paste-buffer -p), e botão direito abre por
// cima do terminal um menu do tmux (Split, Kill, Respawn). Medido em 05/12/2026: um clique do meio entregou ao
// programa o texto copiado antes, e o do direito abriu o menu. Aqui os dois só passam o clique ao programa que
// pediu mouse (send-keys -M não manda nada a quem não pediu), como já faz o botão esquerdo. Cada tecla vai num
// argumento só, entre aspas: um "\;" solto separaria o segundo comando e o tmux o executaria na hora.
const mouseBinds = ` \; bind -T root MouseDown2Pane 'select-pane -t = ; send-keys -M'` +
	` \; bind -T root MouseDown3Pane 'select-pane -t = ; send-keys -M'` +
	` \; bind -T root M-MouseDown3Pane 'select-pane -t = ; send-keys -M'`

// NewSessionCmd sobe o servidor pier com as opções e cria uma sessão desanexada em dir.
func NewSessionCmd(id, dir string, cols, rows int) string {
	return "tmux -L pier -f /dev/null start-server" + serverOpts +
		fmt.Sprintf(` \; new-session -d -s %s -c %s -x %d -y %d`, SessionName(id), Shq(escapeFormat(dir)), cols, rows)
}

// SendTextCmd digita text literalmente na sessão e pressiona Enter.
func SendTextCmd(id, text string) string {
	return fmt.Sprintf("tmux -L pier send-keys -t %s -l %s \\; send-keys -t %s Enter", paneTarget(id), Shq(text), paneTarget(id))
}

// KillCmd encerra a sessão do id.
func KillCmd(id string) string {
	return "tmux -L pier kill-session -t " + target(id)
}

// AttachCmd substitui o processo do shell pelo cliente tmux da sessão. -u: UTF-8 explícito,
// sem depender do LANG da sessão SSH. ignoreSize põe o cliente em "ignore-size" (-f): ele não
// muda o tamanho da janela para os outros clientes (quadros do mural).
func AttachCmd(id string, ignoreSize bool) string {
	flags := ""
	if ignoreSize {
		flags = "-f ignore-size "
	}
	return "exec tmux -u -L pier attach-session " + flags + "-t " + target(id)
}

// ListCmd lista os painéis de todas as sessões do socket pier. Sem tmux imprime "!notmux".
func ListCmd() string {
	return `command -v tmux >/dev/null || echo '!notmux'; tmux -L pier list-panes -a -F '#{session_name}|#{window_activity}|#{window_width}|#{window_height}|#{pane_current_command}' 2>/dev/null || true`
}

// Pane é um painel de uma sessão pier.
type Pane struct {
	Session  string
	Activity time.Time
	Cols     int // largura da janela, em window_width
	Rows     int // altura da janela, em window_height
	Command  string
}

// ParseList lê a saída de ListCmd. Sessões sem o prefixo "pier-" são ignoradas.
func ParseList(out []byte) ([]Pane, error) {
	var panes []Pane
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSuffix(line, "\r")
		if line == "" {
			continue
		}
		if line == "!notmux" {
			return nil, ErrNoTmux
		}
		// O comando vem por último: pode ter "|" dentro.
		parts := strings.SplitN(line, "|", 5)
		if len(parts) != 5 {
			return nil, fmt.Errorf("linha de tmux inválida: %q", line)
		}
		if !strings.HasPrefix(parts[0], prefix) {
			continue
		}
		ts, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil {
			return nil, fmt.Errorf("atividade inválida em %q: %w", line, err)
		}
		cols, err := strconv.Atoi(parts[2])
		if err != nil {
			return nil, fmt.Errorf("tamanho inválido em %q: %w", line, err)
		}
		rows, err := strconv.Atoi(parts[3])
		if err != nil {
			return nil, fmt.Errorf("tamanho inválido em %q: %w", line, err)
		}
		panes = append(panes, Pane{Session: parts[0], Activity: time.Unix(ts, 0), Cols: cols, Rows: rows, Command: parts[4]})
	}
	return panes, nil
}

// IsNoSession diz se o erro é de sessão inexistente ou servidor tmux parado.
func IsNoSession(err error) bool {
	var ee *hosts.ExitError
	if !errors.As(err, &ee) {
		return false
	}
	// Socket nunca criado (ex.: após reinício): "error connecting to <path> (No such file or directory)".
	noSocket := strings.Contains(ee.Stderr, "error connecting to") && strings.Contains(ee.Stderr, "No such file or directory")
	return strings.Contains(ee.Stderr, "can't find session") || strings.Contains(ee.Stderr, "no server running") || noSocket
}

// TitlesCmd lista, por painel de cada sessão pier, o nome da sessão, o host, o host curto e o
// título do painel (#{pane_title}: o que o programa pôs com OSC 2). Sem tmux não imprime nada.
func TitlesCmd() string {
	return `tmux -L pier list-panes -a -F '#{session_name} #{host} #{host_short} #{pane_title}' 2>/dev/null || true`
}

// PaneTitle é o título de um painel e o host onde ele roda.
type PaneTitle struct {
	Host, HostShort, Title string
}

// ParseTitles lê a saída de TitlesCmd, por nome da sessão. Linhas sem o prefixo "pier-" e linhas
// com menos de quatro campos são ignoradas. O título é tudo depois do terceiro espaço: pode ter
// espaços e "|". Título vazio sai como "".
func ParseTitles(out []byte) map[string]PaneTitle {
	res := map[string]PaneTitle{}
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSuffix(line, "\r")
		parts := strings.SplitN(line, " ", 4)
		if len(parts) != 4 || !strings.HasPrefix(parts[0], prefix) {
			continue
		}
		res[parts[0]] = PaneTitle{Host: parts[1], HostShort: parts[2], Title: parts[3]}
	}
	return res
}

// ExternalSession representa uma sessão tmux do servidor padrão do usuário (fora do socket pier).
type ExternalSession struct {
	Name     string    `json:"name"`
	Activity time.Time `json:"activity"`
	Windows  int       `json:"windows"`
	Command  string    `json:"command"`
	Path     string    `json:"path"`
}

var externalNameRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)

// ValidExternalName valida o nome de uma sessão tmux externa.
// Rejeita nomes vazios, fora do padrão seguro, iniciados por "-" ou com o prefixo "pier-".
func ValidExternalName(name string) bool {
	return externalNameRe.MatchString(name) && !strings.HasPrefix(name, "-") && !strings.HasPrefix(name, prefix)
}

// ExternalListCmd lista sessões do socket padrão do tmux (read-only, sem -L pier).
func ExternalListCmd() string {
	return `tmux list-sessions -F '#{session_name}|#{session_activity}|#{session_windows}|#{pane_current_command}|#{pane_current_path}' 2>/dev/null || true`
}

// ParseExternalList lê a saída de ExternalListCmd. Ignora sessões "pier-" e linhas inválidas.
func ParseExternalList(out []byte) []ExternalSession {
	res := []ExternalSession{}
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSuffix(line, "\r")
		if line == "" {
			continue
		}
		// O caminho vem por último: pode conter "|".
		parts := strings.SplitN(line, "|", 5)
		if len(parts) != 5 || !ValidExternalName(parts[0]) {
			continue
		}
		ts, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil {
			continue
		}
		wins, err := strconv.Atoi(parts[2])
		if err != nil || wins < 0 {
			continue
		}
		var act time.Time
		if ts > 0 {
			act = time.Unix(ts, 0).UTC()
		}
		res = append(res, ExternalSession{
			Name:     parts[0],
			Activity: act,
			Windows:  wins,
			Command:  parts[3],
			Path:     parts[4],
		})
	}
	return res
}

// AttachExternalCmd anexa ao socket padrão do tmux (sem -L pier) na sessão informada.
func AttachExternalCmd(name string) string {
	return "exec tmux -u attach-session -t " + Shq("="+name)
}
