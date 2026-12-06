package sshx

import (
	"errors"
	"syscall"
)

// wsaeconnrefused é WSAECONNREFUSED (10061), a recusa de conexão no Windows.
const wsaeconnrefused = syscall.Errno(10061)

func isRefused(err error) bool { return errors.Is(err, wsaeconnrefused) }
