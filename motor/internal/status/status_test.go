package status

import (
	"testing"
	"time"

	"pier/internal/tmux"
)

func TestClassify(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	cases := []struct {
		name string
		pane *tmux.Pane
		want State
	}{
		{"sem painel", nil, Interrupted},
		{"shell bash", &tmux.Pane{Command: "bash", Activity: now}, Shell},
		{"shell parado há muito", &tmux.Pane{Command: "zsh", Activity: now.Add(-time.Hour)}, Shell},
		{"claude ativo há 1 s", &tmux.Pane{Command: "claude", Activity: now.Add(-time.Second)}, Working},
		{"limite da janela ainda conta", &tmux.Pane{Command: "claude", Activity: now.Add(-WorkingWindow)}, Working},
		{"claude parado há 4 s", &tmux.Pane{Command: "claude", Activity: now.Add(-4 * time.Second)}, Waiting},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Classify(now, c.pane); got != c.want {
				t.Fatalf("Classify = %q, quer %q", got, c.want)
			}
		})
	}
}

// ClassifyActivity: trabalhando só se a tela mudou nos últimos WorkingWindow. O horário
// da última saída do painel é só um filtro barato (agy redesenha quadros iguais parado).
func TestClassifyActivity(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	ago := func(d time.Duration) time.Time { return now.Add(-d) }
	cases := []struct {
		name      string
		pane      *tmux.Pane
		changedAt time.Time
		want      State
	}{
		{"sem painel", nil, now, Interrupted},
		{"shell bash", &tmux.Pane{Command: "bash", Activity: now}, now, Shell},
		{"shell parado há muito", &tmux.Pane{Command: "zsh", Activity: ago(time.Hour)}, ago(time.Hour), Shell},
		{"atividade e tela mudaram há 1 s", &tmux.Pane{Command: "claude", Activity: ago(time.Second)}, ago(time.Second), Working},
		{"tela mudou no limite da janela", &tmux.Pane{Command: "claude", Activity: now}, ago(WorkingWindow), Working},
		{"tela mudou há mais que a janela", &tmux.Pane{Command: "claude", Activity: now}, ago(WorkingWindow + time.Second), Waiting},
		{"agy: atividade recente, tela igual há 10 s", &tmux.Pane{Command: "agy", Activity: now}, ago(10 * time.Second), Waiting},
		{"atividade antiga, tela mudou agora", &tmux.Pane{Command: "claude", Activity: ago(4 * time.Second)}, now, Waiting},
		{"sem linha de base (zero)", &tmux.Pane{Command: "claude", Activity: now}, time.Time{}, Waiting},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ClassifyActivity(now, c.pane, c.changedAt); got != c.want {
				t.Fatalf("ClassifyActivity = %q, quer %q", got, c.want)
			}
		})
	}
}
