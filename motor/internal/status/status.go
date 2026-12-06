// Package status diz em que estado está uma sessão, a partir do painel tmux dela.
package status

import (
	"time"

	"pier/internal/tmux"
)

// State é o estado de uma sessão na listagem.
type State string

const (
	Working     State = "working"
	Waiting     State = "waiting"
	Shell       State = "shell"
	Interrupted State = "interrupted"
	Offline     State = "offline"
)

// WorkingWindow é quanto tempo sem atividade ainda conta como trabalhando.
const WorkingWindow = 3 * time.Second

// Shells são os programas que indicam um shell puro, sem agente rodando.
var Shells = map[string]bool{"bash": true, "zsh": true, "sh": true, "fish": true, "dash": true}

// Classify devolve o estado de uma sessão. Sem painel, ela foi interrompida.
func Classify(now time.Time, pane *tmux.Pane) State {
	if pane == nil {
		return Interrupted
	}
	if Shells[pane.Command] {
		return Shell
	}
	if now.Sub(pane.Activity) <= WorkingWindow {
		return Working
	}
	return Waiting
}

// ClassifyActivity devolve o estado a partir da tela. Trabalhando exige que a tela tenha
// mudado nos últimos WorkingWindow (contentChangedAt, medido pelo motor entre consultas).
// pane.Activity, a última saída do painel, só filtra: agy redesenha quadros iguais parado,
// então saída recente sozinha não basta. Sem linha de base (zero), não há como afirmar.
func ClassifyActivity(now time.Time, pane *tmux.Pane, contentChangedAt time.Time) State {
	if pane == nil {
		return Interrupted
	}
	if Shells[pane.Command] {
		return Shell
	}
	if now.Sub(pane.Activity) > WorkingWindow {
		return Waiting
	}
	if contentChangedAt.IsZero() || now.Sub(contentChangedAt) > WorkingWindow {
		return Waiting
	}
	return Working
}
