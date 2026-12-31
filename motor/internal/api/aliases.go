package api

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"

	"pier/internal/sshuri"
	"pier/internal/sshx"
	"pier/internal/store"
)

// aliasBody aceita uri ou os campos separados.
type aliasBody struct {
	Name string `json:"name"`
	URI  string `json:"uri"`
	User string `json:"user"`
	Host string `json:"host"`
	Port int    `json:"port"`
}

// target devolve o destino do corpo: pela uri, se vier, senão pelos campos.
// Aceita também "usuario@host[:porta]" sem o esquema "ssh://".
func (b aliasBody) target() (sshx.Target, error) {
	if raw := strings.TrimSpace(b.URI); raw != "" {
		if !strings.Contains(raw, "://") {
			if strings.Count(raw, "@") != 1 || strings.ContainsAny(raw, "/?#") {
				return sshx.Target{}, badRequest("use usuario@host (ou ssh://usuario@host) ou importe do ~/.ssh/config")
			}
			raw = "ssh://" + raw
		}
		user, host, port, _, err := sshuri.Parse(raw)
		if err != nil {
			return sshx.Target{}, badRequest(err.Error())
		}
		return sshx.Target{User: user, Host: host, Port: port}, nil
	}
	return sshx.Target{User: b.User, Host: b.Host, Port: b.Port}, nil
}

type sshConfigView struct {
	Name   string `json:"name"`
	User   string `json:"user"`
	Host   string `json:"host"`
	Port   int    `json:"port"`
	Exists bool   `json:"exists"`
}

func (s *server) listSSHConfig(w http.ResponseWriter, r *http.Request) {
	out := []sshConfigView{}
	if s.d.ReadSSHConfig == nil {
		writeJSON(w, http.StatusOK, map[string]any{"hosts": out})
		return
	}
	entries, err := s.d.ReadSSHConfig()
	if errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusOK, map[string]any{"hosts": out})
		return
	}
	if err != nil {
		if strings.Contains(err.Error(), "arquivo ssh config excede") {
			writeErr(w, http.StatusInternalServerError, "internal", "arquivo ~/.ssh/config excede 1 MiB")
			return
		}
		writeErr(w, http.StatusInternalServerError, "internal", "não foi possível ler ~/.ssh/config")
		return
	}
	st := s.d.Store.Get()
	saved := make(map[string]bool, len(st.Aliases))
	for _, a := range st.Aliases {
		saved[a.Name] = true
	}
	for _, e := range entries {
		out = append(out, sshConfigView{
			Name:   e.Name,
			User:   e.User,
			Host:   e.Host,
			Port:   e.Port,
			Exists: saved[e.Name],
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"hosts": out})
}

func (s *server) listAliases(w http.ResponseWriter, r *http.Request) {
	st := s.d.Store.Get()
	writeJSON(w, http.StatusOK, map[string]any{"aliases": nonNil(store.SortedAliases(st))})
}

func (s *server) createAlias(w http.ResponseWriter, r *http.Request) {
	var b aliasBody
	if !decodeBody(w, r, &b) {
		return
	}
	t, err := b.target()
	if err != nil {
		fail(w, err)
		return
	}
	a := store.Alias{Name: b.Name, User: t.User, Host: t.Host, Port: t.Port}
	if err := store.ValidateAlias(a); err != nil {
		fail(w, badRequest(err.Error()))
		return
	}
	err = s.d.Store.Update(func(st *store.State) error {
		if _, ok := store.FindAlias(*st, a.Name); ok {
			return conflict("máquina já existe: " + a.Name)
		}
		store.AppendAlias(st, a)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	s.invalidateSessions()
	writeJSON(w, http.StatusCreated, a)
}

// checkTarget confere o destino de um teste antes de discar.
func checkTarget(t sshx.Target) error {
	switch {
	case t.User == "":
		return badRequest("sem usuário")
	case t.Host == "":
		return badRequest("sem host")
	case t.Port < 1 || t.Port > 65535:
		return badRequest(fmt.Sprintf("porta inválida: %d", t.Port))
	}
	return nil
}

type testResponse struct {
	Result      string `json:"result"`
	Detail      string `json:"detail"`
	Fingerprint string `json:"fingerprint"`
	Key         string `json:"key"`
	User        string `json:"user"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	HostPort    string `json:"hostPort"`
}

func (s *server) testAlias(w http.ResponseWriter, r *http.Request) {
	var b aliasBody
	if !decodeBody(w, r, &b) {
		return
	}
	t, err := b.target()
	if err == nil {
		err = checkTarget(t)
	}
	if err != nil {
		fail(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	res := s.d.Test(ctx, t)
	writeJSON(w, http.StatusOK, testResponse{
		Result: res.Result, Detail: res.Detail, Fingerprint: res.Fingerprint, Key: res.Key,
		User: t.User, Host: t.Host, Port: t.Port, HostPort: t.HostPort(),
	})
}

func (s *server) deleteAlias(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	err := s.d.Store.Update(func(st *store.State) error {
		i := slices.IndexFunc(st.Aliases, func(a store.Alias) bool { return a.Name == name })
		if i < 0 {
			return notFound("máquina não encontrada: " + name)
		}
		// Só as pastas legadas (ainda no state.json) seguram o alias. As da máquina ficam no
		// registro dela e não impedem apagar o alias.
		for _, ws := range st.Workspaces {
			if ws.Alias == name {
				return conflict(fmt.Sprintf("a máquina %s é usada pelo projeto %s", name, ws.Label))
			}
		}
		st.Aliases = slices.Delete(st.Aliases, i, i+1)
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	s.invalidateSessions()
	s.forget(name)
	w.WriteHeader(http.StatusNoContent)
}

// moveAlias leva o alias para a posição + delta na lista de máquinas.
func (s *server) moveAlias(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	var b struct {
		Delta int `json:"delta"`
	}
	if !decodeBody(w, r, &b) {
		return
	}
	if err := checkDelta(b.Delta); err != nil {
		fail(w, err)
		return
	}
	err := s.d.Store.Update(func(st *store.State) error {
		if _, ok := store.FindAlias(*st, name); !ok {
			return notFound("máquina não encontrada: " + name)
		}
		if err := store.MoveAlias(st, name, b.Delta); err != nil {
			return badRequest(err.Error())
		}
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	s.invalidateSessions()
	w.WriteHeader(http.StatusNoContent)
}

type reconnectResponse struct {
	Result string `json:"result"`
	Detail string `json:"detail"`
}

// reconnectAlias descarta a conexão de controle em cache, limpa a listagem e sonda a máquina já
// com uma conexão nova no pool, devolvendo o código classificado ("ok", "timeout", "refused"…).
func (s *server) reconnectAlias(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	st := s.d.Store.Get()
	if _, ok := store.FindAlias(st, name); !ok {
		fail(w, notFound("máquina não encontrada: "+name))
		return
	}
	s.forget(name)
	s.invalidateSessions()
	res := reconnectResponse{Result: "ok"}
	if s.d.DirCheck != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		if err := s.d.DirCheck(ctx, name, "."); err != nil {
			res.Result = sshx.Classify(err)
			res.Detail = err.Error()
		}
		s.invalidateSessions()
	}
	writeJSON(w, http.StatusOK, res)
}

// invalidateSessions descarta a listagem de sessões, para que a próxima leitura veja a mudança de
// máquinas (criar, apagar, mover, importar) e não a de antes.
func (s *server) invalidateSessions() {
	if s.d.Sessions != nil {
		s.d.Sessions.Invalidate()
	}
}

// hostPortOf devolve host:porta de um alias, no formato das chaves de host.
func hostPortOf(a store.Alias) string {
	return net.JoinHostPort(a.Host, strconv.Itoa(a.Port))
}

type hostKeyBody struct {
	HostPort string `json:"hostPort"`
	Key      string `json:"key"`
}

// sameKey diz se as duas chaves autorizadas são a mesma chave pública.
func sameKey(a, b string) bool {
	ka, _, _, _, err := ssh.ParseAuthorizedKey([]byte(a))
	if err != nil {
		return false
	}
	kb, _, _, _, err := ssh.ParseAuthorizedKey([]byte(b))
	if err != nil {
		return false
	}
	return bytes.Equal(ka.Marshal(), kb.Marshal())
}

// putHostKey confia numa host key pela primeira vez. Uma chave já salva não é trocada:
// se a chave nova for diferente, responde 409 e a chave antiga continua valendo. Para
// trocar, é preciso apagar a salva antes (DELETE).
func (s *server) putHostKey(w http.ResponseWriter, r *http.Request) {
	var b hostKeyBody
	if !decodeBody(w, r, &b) {
		return
	}
	hp, err := store.NormHostPort(b.HostPort)
	if err != nil {
		fail(w, badRequest(err.Error()))
		return
	}
	key := strings.TrimSpace(b.Key)
	if err := store.ValidHostKey(key); err != nil {
		fail(w, badRequest(err.Error()))
		return
	}
	err = s.d.Store.Update(func(st *store.State) error {
		for _, hk := range st.HostKeys {
			if hk.HostPort == hp {
				if sameKey(hk.Key, key) {
					return nil
				}
				return conflict("esta máquina já tem outra chave salva: apague a chave da máquina antes")
			}
		}
		st.HostKeys = append(st.HostKeys, store.HostKey{HostPort: hp, Key: key})
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type hostKeyView struct {
	HostPort    string `json:"hostPort"`
	Key         string `json:"key"`
	Fingerprint string `json:"fingerprint"`
}

func (s *server) listHostKeys(w http.ResponseWriter, r *http.Request) {
	st := s.d.Store.Get()
	out := make([]hostKeyView, 0, len(st.HostKeys))
	for _, hk := range st.HostKeys {
		v := hostKeyView{HostPort: hk.HostPort, Key: hk.Key}
		if pk, _, _, _, err := ssh.ParseAuthorizedKey([]byte(hk.Key)); err == nil {
			v.Fingerprint = ssh.FingerprintSHA256(pk)
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, map[string]any{"hostKeys": out})
}

func (s *server) deleteHostKey(w http.ResponseWriter, r *http.Request) {
	// r.PathValue já vem sem escape de URL: não se faz PathUnescape de novo.
	hp := r.PathValue("hostport")
	var onHost []string // aliases que apontam para esta host:porta: a conexão deles usa a chave apagada
	err := s.d.Store.Update(func(st *store.State) error {
		i := slices.IndexFunc(st.HostKeys, func(k store.HostKey) bool { return k.HostPort == hp })
		if i < 0 {
			return notFound("chave da máquina não encontrada: " + hp)
		}
		st.HostKeys = slices.Delete(st.HostKeys, i, i+1)
		onHost = onHost[:0]
		for _, a := range st.Aliases {
			if hostPortOf(a) == hp {
				onHost = append(onHost, a.Name)
			}
		}
		return nil
	})
	if err != nil {
		fail(w, err)
		return
	}
	for _, name := range onHost {
		s.forget(name)
	}
	w.WriteHeader(http.StatusNoContent)
}
