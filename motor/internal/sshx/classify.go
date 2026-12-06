package sshx

import (
	"context"
	"errors"
	"net"
	"os"
	"strings"
)

// Classify mapeia um erro de conexão para um código estável.
// Valores: "ok", "refused", "auth", "timeout", "hostkey-unknown", "hostkey-mismatch", "error".
func Classify(err error) string {
	if err == nil {
		return "ok"
	}
	var hke *HostKeyError
	if errors.As(err, &hke) {
		if hke.Mismatch {
			return "hostkey-mismatch"
		}
		return "hostkey-unknown"
	}
	if isRefused(err) {
		return "refused"
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) {
		return "timeout"
	}
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		return "timeout"
	}
	// Fallback por texto: o ssh não expõe tipos para estes casos.
	msg := err.Error()
	switch {
	case strings.Contains(msg, "unable to authenticate"):
		return "auth"
	case strings.Contains(msg, "connection refused"):
		return "refused"
	case strings.Contains(msg, "i/o timeout"):
		return "timeout"
	}
	return "error"
}
