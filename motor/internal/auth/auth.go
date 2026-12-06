// Package auth cuida dos tokens de acesso à API e da contagem de tentativas falhas.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"sync"
	"time"

	"pier/internal/store"
)

// Mint cria um token de 32 bytes aleatórios (43 caracteres base64url sem padding)
// e devolve também o hash SHA-256 que vai para o store. O token não é guardado.
func Mint() (token, hash string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", err
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, Hash(token), nil
}

// Hash devolve o SHA-256 hexadecimal de token.
func Hash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// Check procura o token apresentado entre os ativos. Compara todos, sem parar no
// primeiro, para que o tempo não revele qual posição bateu. Tokens revogados não contam.
func Check(tokens []store.Token, presented string) (label string, ok bool) {
	want := []byte(Hash(presented))
	found := false
	for _, t := range tokens {
		if t.Revoked != nil {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(t.Hash), want) == 1 && !found {
			label, found = t.Label, true
		}
	}
	return label, found
}

const (
	maxFails   = 5
	failWindow = time.Minute
)

// Limiter conta falhas de autenticação por IP numa janela deslizante de um minuto.
// O zero é pronto para uso. Now, se nil, usa o relógio do sistema.
type Limiter struct {
	Now func() time.Time

	mu    sync.Mutex
	fails map[string][]time.Time
}

func (l *Limiter) now() time.Time {
	if l.Now != nil {
		return l.Now()
	}
	return time.Now()
}

// prune tira as falhas fora da janela de ip. Quem chama segura mu.
func (l *Limiter) prune(ip string) []time.Time {
	cutoff := l.now().Add(-failWindow)
	kept := l.fails[ip][:0]
	for _, t := range l.fails[ip] {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(l.fails, ip)
		return nil
	}
	l.fails[ip] = kept
	return kept
}

// Allowed diz se ip ainda pode tentar. Com maxFails falhas na janela, não pode.
func (l *Limiter) Allowed(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.prune(ip)) < maxFails
}

// Fail registra uma tentativa falha de ip.
func (l *Limiter) Fail(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.fails == nil {
		l.fails = map[string][]time.Time{}
	}
	l.prune(ip)
	l.fails[ip] = append(l.fails[ip], l.now())
}
