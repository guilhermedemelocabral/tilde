package hosts

import (
	"context"
	"errors"
	"io"
	"testing"

	"golang.org/x/crypto/ssh"
)

// Pina a regra "comando concluído vence o ctx": o resultado de Run não depende de
// o ctx ter expirado depois que o comando terminou.
func TestDecideCompletedRunWinsOverCtx(t *testing.T) {
	exit := &ssh.ExitError{}
	cases := []struct {
		name   string
		runErr error
		fired  bool
		want   error
	}{
		{"sucesso, ctx expirou depois", nil, true, nil},
		{"código de saída, ctx expirou depois", exit, true, exit},
		{"sem término, ctx expirou", io.EOF, true, context.DeadlineExceeded},
		{"sem término, ctx ainda vivo", io.EOF, false, io.EOF},
		{"sucesso, ctx vivo", nil, false, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := decide(c.runErr, c.fired, context.DeadlineExceeded)
			if !errors.Is(got, c.want) && got != c.want {
				t.Errorf("decide(%v, %v) = %v, esperava %v", c.runErr, c.fired, got, c.want)
			}
		})
	}
}
