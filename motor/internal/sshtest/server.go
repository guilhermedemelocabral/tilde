// Package sshtest sobe um servidor SSH em 127.0.0.1 para os testes do motor.
package sshtest

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"fmt"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"testing"

	"golang.org/x/crypto/ssh"
)

// Server é um servidor SSH de teste. Conns conta conexões TCP aceitas.
type Server struct {
	Addr    string
	HostKey ssh.PublicKey

	conns      atomic.Int64
	rejectNext atomic.Int32
	mu         sync.Mutex
	active     map[net.Conn]struct{}
	gate       chan struct{} // não nulo = congelado; fechado = descongelado
}

// gatedConn segura leituras e escritas enquanto o servidor estiver congelado.
// Não fecha a conexão: o cliente só vê silêncio.
type gatedConn struct {
	net.Conn
	s *Server
}

func (g *gatedConn) Read(b []byte) (int, error) {
	n, err := g.Conn.Read(b)
	g.s.waitThawed()
	return n, err
}

func (g *gatedConn) Write(b []byte) (int, error) {
	g.s.waitThawed()
	return g.Conn.Write(b)
}

// Start sobe um servidor com host key ed25519 nova. Aceita só clientKey e
// executa cada requisição "exec" com exec. Devolve o endereço e a host key.
func Start(t *testing.T, clientKey ssh.PublicKey,
	exec func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32) (addr string, hostKey ssh.PublicKey) {
	t.Helper()
	s := StartServer(t, clientKey, exec)
	return s.Addr, s.HostKey
}

// StartServer é como Start, mas devolve o handle para contar conexões e derrubá-las.
func StartServer(t *testing.T, clientKey ssh.PublicKey,
	exec func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32) *Server {
	t.Helper()
	return StartServerWithHostKeys(t, clientKey, exec)
}

// StartServerWithHostKeys é como StartServer, mas anuncia todas as hostKeys dadas
// (o cliente escolhe o tipo). Sem hostKeys, gera uma ed25519 nova.
// HostKey do handle é a primeira chave dada.
func StartServerWithHostKeys(t *testing.T, clientKey ssh.PublicKey,
	exec func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32, hostKeys ...ssh.Signer) *Server {
	t.Helper()
	if len(hostKeys) == 0 {
		_, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		signer, err := ssh.NewSignerFromKey(priv)
		if err != nil {
			t.Fatal(err)
		}
		hostKeys = []ssh.Signer{signer}
	}
	cfg := &ssh.ServerConfig{
		PublicKeyCallback: func(_ ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if clientKey != nil && bytes.Equal(key.Marshal(), clientKey.Marshal()) {
				return &ssh.Permissions{}, nil
			}
			return nil, fmt.Errorf("chave não autorizada")
		},
	}
	for _, hk := range hostKeys {
		cfg.AddHostKey(hk)
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{
		Addr:    ln.Addr().String(),
		HostKey: hostKeys[0].PublicKey(),
		active:  map[net.Conn]struct{}{},
	}
	t.Cleanup(func() {
		s.Unfreeze()
		ln.Close()
		s.DropConns()
	})
	go func() {
		for {
			nc, err := ln.Accept()
			if err != nil {
				return
			}
			s.conns.Add(1)
			g := &gatedConn{Conn: nc, s: s}
			s.track(g)
			go s.serve(g, cfg, exec)
		}
	}()
	return s
}

// Conns devolve quantas conexões TCP o servidor aceitou desde o início.
func (s *Server) Conns() int { return int(s.conns.Load()) }

// ActiveConns devolve quantas conexões TCP ainda estão abertas no servidor.
func (s *Server) ActiveConns() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.active)
}

// RejectNextSessions faz o servidor recusar os próximos n canais de sessão
// (como o MaxSessions do sshd). A conexão continua viva.
func (s *Server) RejectNextSessions(n int) { s.rejectNext.Add(int32(n)) }

func (s *Server) takeReject() bool {
	for {
		n := s.rejectNext.Load()
		if n <= 0 {
			return false
		}
		if s.rejectNext.CompareAndSwap(n, n-1) {
			return true
		}
	}
}

// DropConns fecha à força todas as conexões ativas.
func (s *Server) DropConns() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.active {
		c.Close()
	}
	s.active = map[net.Conn]struct{}{}
}

// Freeze congela todas as conexões (ativas e futuras): nada é lido nem respondido,
// mas nenhuma conexão é fechada.
func (s *Server) Freeze() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gate == nil {
		s.gate = make(chan struct{})
	}
}

// Unfreeze descongela as conexões.
func (s *Server) Unfreeze() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gate != nil {
		close(s.gate)
		s.gate = nil
	}
}

func (s *Server) waitThawed() {
	s.mu.Lock()
	g := s.gate
	s.mu.Unlock()
	if g != nil {
		<-g
	}
}

func (s *Server) track(nc net.Conn) {
	s.mu.Lock()
	s.active[nc] = struct{}{}
	s.mu.Unlock()
}

func (s *Server) untrack(nc net.Conn) {
	s.mu.Lock()
	delete(s.active, nc)
	s.mu.Unlock()
}

func (s *Server) serve(nc net.Conn, cfg *ssh.ServerConfig,
	exec func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32) {
	defer s.untrack(nc)
	sc, chans, reqs, err := ssh.NewServerConn(nc, cfg)
	if err != nil {
		nc.Close()
		return
	}
	defer sc.Close()
	go ssh.DiscardRequests(reqs)
	for nch := range chans {
		if nch.ChannelType() != "session" {
			nch.Reject(ssh.UnknownChannelType, "só sessão")
			continue
		}
		if s.takeReject() {
			nch.Reject(ssh.ResourceShortage, "MaxSessions")
			continue
		}
		ch, creqs, err := nch.Accept()
		if err != nil {
			continue
		}
		go handleSession(ch, creqs, exec)
	}
}

func handleSession(ch ssh.Channel, reqs <-chan *ssh.Request,
	exec func(cmd string, stdin io.Reader, stdout, stderr io.Writer) uint32) {
	for req := range reqs {
		switch req.Type {
		case "pty-req", "env", "window-change":
			req.Reply(true, nil)
		case "exec", "shell":
			var cmd string
			if req.Type == "exec" {
				var p struct{ Command string }
				ssh.Unmarshal(req.Payload, &p)
				cmd = p.Command
			}
			req.Reply(true, nil)
			code := exec(cmd, ch, ch, ch.Stderr())
			ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{code}))
			ch.Close()
			return
		default:
			req.Reply(false, nil)
		}
	}
}
