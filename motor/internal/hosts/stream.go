package hosts

import (
	"errors"
	"io"

	"golang.org/x/crypto/ssh"
)

// Stream é um PTY remoto: lê a saída, escreve a entrada, redimensiona e espera o fim.
type Stream interface {
	io.Reader
	io.Writer
	Resize(cols, rows int) error
	Wait() (int, error)
	Close() error
}

// sshStream é dono da sua conexão própria (c): Close fecha sessão e conexão.
// Wait não fecha nada, porque a saída ainda não lida ficaria presa no canal.
type sshStream struct {
	s      *ssh.Session
	stdin  io.WriteCloser
	stdout io.Reader
	c      *ssh.Client
	stopKA func()
}

func (st *sshStream) Read(b []byte) (int, error)  { return st.stdout.Read(b) }
func (st *sshStream) Write(b []byte) (int, error) { return st.stdin.Write(b) }

// Resize envia window-change. A assinatura recebe colunas antes de linhas;
// o ssh espera linhas antes de colunas.
func (st *sshStream) Resize(cols, rows int) error {
	return st.s.WindowChange(rows, cols)
}

// Wait espera o fim do processo remoto e devolve o código de saída (0 se não houve).
func (st *sshStream) Wait() (int, error) {
	err := st.s.Wait()
	if err == nil {
		return 0, nil
	}
	var ee *ssh.ExitError
	if errors.As(err, &ee) {
		return ee.ExitStatus(), nil
	}
	return -1, err
}

// Close para o keepalive e fecha a conexão primeiro: assim nada fica preso num
// canal travado. A sessão é fechada depois, sem bloquear.
func (st *sshStream) Close() error {
	st.stopKA()
	st.c.Close()
	go st.s.Close()
	return nil
}
