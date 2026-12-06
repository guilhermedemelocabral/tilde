// Package sshuri faz o parse de URIs ssh://usuario@host[:porta][/caminho].
package sshuri

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
)

// Parse devolve usuário, host (sem colchetes em IPv6), porta (22 se ausente)
// e caminho. Exige esquema ssh e usuário.
func Parse(s string) (user, host string, port int, path string, err error) {
	u, err := url.Parse(s)
	if err != nil {
		return "", "", 0, "", err
	}
	if u.Scheme != "ssh" {
		return "", "", 0, "", fmt.Errorf("esquema inválido %q: use ssh://", u.Scheme)
	}
	if u.User == nil || u.User.Username() == "" {
		return "", "", 0, "", errors.New("URI sem usuário: use ssh://usuario@host")
	}
	host = u.Hostname()
	if host == "" {
		return "", "", 0, "", errors.New("URI sem host")
	}
	port = 22
	if p := u.Port(); p != "" {
		port, err = strconv.Atoi(p)
		if err != nil || port < 1 || port > 65535 {
			return "", "", 0, "", fmt.Errorf("porta inválida: %q", p)
		}
	}
	return u.User.Username(), host, port, u.Path, nil
}
