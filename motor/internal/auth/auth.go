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
	maxFails      = 5
	failWindow    = time.Minute
	maxTrackedIPs = 4096
)

// Limiter conta falhas de autenticação por IP numa janela deslizante de um minuto.
// O zero é pronto para uso. Now, se nil, usa o relógio do sistema.
type Limiter struct {
	Now func() time.Time

	mu        sync.Mutex
	fails     map[string][]time.Time
	lastSweep time.Time
}

func (l *Limiter) now() time.Time {
	if l.Now != nil {
		return l.Now()
	}
	return time.Now()
}

// pruneAt tira as falhas fora da janela de ip usando now. Quem chama segura mu.
func (l *Limiter) pruneAt(ip string, now time.Time) []time.Time {
	list, ok := l.fails[ip]
	if !ok {
		return nil
	}
	cutoff := now.Add(-failWindow)
	kept := list[:0]
	for _, t := range list {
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

// sweepLocked remove entradas expiradas de todos os IPs. Quem chama segura mu.
func (l *Limiter) sweepLocked(now time.Time) {
	cutoff := now.Add(-failWindow)
	for ip, list := range l.fails {
		kept := list[:0]
		for _, t := range list {
			if t.After(cutoff) {
				kept = append(kept, t)
			}
		}
		if len(kept) == 0 {
			delete(l.fails, ip)
		} else {
			l.fails[ip] = kept
		}
	}
	l.lastSweep = now
}

// maybeSweepLocked executa limpeza global quando passou failWindow ou atingiu o teto.
func (l *Limiter) maybeSweepLocked(now time.Time) {
	if len(l.fails) == 0 {
		l.lastSweep = now
		return
	}
	if l.lastSweep.IsZero() || now.Sub(l.lastSweep) >= failWindow || len(l.fails) >= maxTrackedIPs {
		l.sweepLocked(now)
	}
}

// evictOldestLocked remove a chave com a falha mais antiga para respeitar maxTrackedIPs,
// preferindo entradas não bloqueadas (len(list) < maxFails) para não liberar IPs bloqueados.
func (l *Limiter) evictOldestLocked() {
	var oldestOpenIP string
	var oldestOpenTime time.Time
	hasOpen := false
	var oldestBlockedIP string
	var oldestBlockedTime time.Time
	hasBlocked := false
	for ip, list := range l.fails {
		if len(list) == 0 {
			delete(l.fails, ip)
			return
		}
		last := list[len(list)-1]
		if len(list) < maxFails {
			if !hasOpen || last.Before(oldestOpenTime) {
				oldestOpenIP, oldestOpenTime, hasOpen = ip, last, true
			}
		} else if !hasBlocked || last.Before(oldestBlockedTime) {
			oldestBlockedIP, oldestBlockedTime, hasBlocked = ip, last, true
		}
	}
	if hasOpen {
		delete(l.fails, oldestOpenIP)
	} else if hasBlocked {
		delete(l.fails, oldestBlockedIP)
	}
}

// Allowed diz se ip ainda pode tentar. Com maxFails falhas na janela, não pode.
func (l *Limiter) Allowed(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.maybeSweepLocked(now)
	return len(l.pruneAt(ip, now)) < maxFails
}

// Fail registra uma tentativa falha de ip.
func (l *Limiter) Fail(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if l.fails == nil {
		l.fails = map[string][]time.Time{}
		l.lastSweep = now
	}
	l.maybeSweepLocked(now)
	if _, exists := l.fails[ip]; !exists && len(l.fails) >= maxTrackedIPs {
		l.evictOldestLocked()
	}
	l.pruneAt(ip, now)
	l.fails[ip] = append(l.fails[ip], now)
}
