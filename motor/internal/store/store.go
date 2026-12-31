// Package store guarda o estado local do motor (state.json).
package store

import (
	"cmp"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"pier/internal/order"
)

type Alias struct {
	Name  string `json:"name"`
	User  string `json:"user"`
	Host  string `json:"host"`
	Port  int    `json:"port"`
	Order int    `json:"order"`
}

type Workspace struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Alias string `json:"alias"`
	Dir   string `json:"dir"`
	Order int    `json:"order"`
}

type Launcher struct {
	Name   string `json:"name"`
	Cmd    string `json:"cmd"`
	Resume string `json:"resume"`
}

type Token struct {
	Label   string     `json:"label"`
	Hash    string     `json:"hash"`
	Created time.Time  `json:"created"`
	Revoked *time.Time `json:"revoked,omitempty"`
}

type HostKey struct {
	HostPort string `json:"hostPort"`
	Key      string `json:"key"`
}

type State struct {
	Version int `json:"version"`
	// SeedApplied: o seed de build já foi decidido (aplicado ou não). Nunca se aplica de novo.
	SeedApplied bool        `json:"seedApplied,omitempty"`
	Aliases     []Alias     `json:"aliases"`
	Workspaces  []Workspace `json:"workspaces"`
	Launchers   []Launcher  `json:"launchers"`
	Tokens      []Token     `json:"tokens"`
	HostKeys    []HostKey   `json:"hostKeys"`
	// WallLayouts: layouts salvos do Mural (só web). Wall: disposição do Mural; nil = padrão.
	WallLayouts []WallLayout `json:"wallLayouts,omitempty"`
	Wall        *Wall        `json:"wall,omitempty"`
}

// lockWait é quanto Update espera pelo lock de outro processo; lockStale é a idade
// a partir da qual um lock é tirado do caminho (o processo que o criou morreu).
const (
	lockWait  = 5 * time.Second
	lockStale = 30 * time.Second
)

// Store é o state.json protegido por mutex. Escritas são atômicas e feitas sob um
// lock de arquivo (state.json.lock), para que processos diferentes (pier serve e
// pier token) não se apaguem. A marca do arquivo (mtime e tamanho) diz quando o
// estado em memória ficou velho e precisa ser relido.
type Store struct {
	mu    sync.Mutex
	path  string
	st    State
	stamp fileStamp
}

// fileStamp é o mtime e o tamanho do arquivo quando o estado foi lido ou gravado.
type fileStamp struct {
	ok    bool // false: arquivo ausente
	mtime time.Time
	size  int64
}

func statOf(path string) (fileStamp, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return fileStamp{}, err
	}
	return fileStamp{ok: true, mtime: fi.ModTime(), size: fi.Size()}, nil
}

func (a fileStamp) same(b fileStamp) bool {
	return a.ok == b.ok && a.size == b.size && a.mtime.Equal(b.mtime)
}

// readState lê e decodifica o arquivo. A marca é tirada antes da leitura: se o
// arquivo mudar no meio, a marca fica velha e a próxima consulta relê.
func readState(path string) (State, fileStamp, error) {
	stamp, err := statOf(path)
	if err != nil {
		return State{}, fileStamp{}, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return State{}, fileStamp{}, err
	}
	var st State
	if err := json.Unmarshal(data, &st); err != nil {
		return State{}, fileStamp{}, fmt.Errorf("state.json inválido: %w", err)
	}
	return st, stamp, nil
}

// Open lê o arquivo em path. Se não existir, cria o estado padrão e grava.
func Open(path string) (*Store, error) {
	s := &Store{path: path}
	st, stamp, err := readState(path)
	if errors.Is(err, os.ErrNotExist) {
		unlock, lerr := lockFile(path + ".lock")
		if lerr != nil {
			return nil, lerr
		}
		defer unlock()
		if st, stamp, rerr := readState(path); rerr == nil {
			s.st, s.stamp = st, stamp
			return s, nil
		} else if !errors.Is(rerr, os.ErrNotExist) {
			return nil, rerr
		}
		s.st = State{Version: 1, Launchers: DefaultLaunchers()}
		if err := s.save(s.st); err != nil {
			return nil, err
		}
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	s.st, s.stamp = st, stamp
	return s, nil
}

// Get devolve uma cópia profunda do estado. Relê o arquivo se ele mudou em disco
// desde a última leitura (outro processo gravou). Se a leitura falhar, vale o estado
// que já estava em memória.
func (s *Store) Get() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = s.reloadLocked()
	return cloneState(s.st)
}

// reloadLocked relê o arquivo se a marca mudou. Arquivo removido mantém o estado
// em memória. Quem chama segura mu.
func (s *Store) reloadLocked() error {
	cur, err := statOf(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if cur.same(s.stamp) {
		return nil
	}
	st, stamp, err := readState(s.path)
	if err != nil {
		return err
	}
	s.st, s.stamp = st, stamp
	return nil
}

// Update aplica fn sobre uma cópia do estado. Se fn der erro, nada muda.
// Caso contrário grava em disco e só então publica a nova versão. Antes de aplicar
// fn, segura o lock de arquivo e relê o que outro processo tiver gravado.
func (s *Store) Update(fn func(*State) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	unlock, err := lockFile(s.path + ".lock")
	if err != nil {
		return err
	}
	defer unlock()
	if err := s.reloadLocked(); err != nil {
		return err
	}
	next := cloneState(s.st)
	if err := fn(&next); err != nil {
		return err
	}
	if err := s.save(next); err != nil {
		return err
	}
	s.st = next
	return nil
}

// Lookup devolve a chave authorized_keys guardada para host:port.
func (s *Store) Lookup(hostport string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = s.reloadLocked()
	for _, hk := range s.st.HostKeys {
		if hk.HostPort == hostport {
			return hk.Key, true
		}
	}
	return "", false
}

// lockFile cria path em modo exclusivo gravando um token único e devolve a função que
// o solta apenas se o arquivo ainda contiver esse token. Se outro processo o segura,
// espera até lockWait. Um lock com mais de lockStale vem de um processo que morreu no
// meio de um Update: só é removido após rechecar token e ModTime para não apagar o lock
// fresco de outro processo.
func lockFile(path string) (func(), error) {
	deadline := time.Now().Add(lockWait)
	for {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			token := NewID() + NewID() + NewID() + NewID()
			_, werr := f.WriteString(token)
			cerr := f.Close()
			if werr != nil || cerr != nil {
				_ = os.Remove(path)
				if werr != nil {
					return nil, werr
				}
				return nil, cerr
			}
			return func() {
				if cur, rerr := os.ReadFile(path); rerr == nil && string(cur) == token {
					_ = os.Remove(path)
				}
			}, nil
		}
		if !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
		if fi, serr := os.Stat(path); serr == nil && time.Since(fi.ModTime()) > lockStale {
			removed := false
			staleTok, rerr := os.ReadFile(path)
			if rerr == nil {
				if fi2, serr2 := os.Stat(path); serr2 == nil && fi2.ModTime().Equal(fi.ModTime()) && time.Since(fi2.ModTime()) > lockStale {
					if curTok, rerr2 := os.ReadFile(path); rerr2 == nil && string(curTok) == string(staleTok) {
						if fi3, serr3 := os.Stat(path); serr3 == nil && fi3.ModTime().Equal(fi.ModTime()) {
							if rmErr := os.Remove(path); rmErr == nil {
								removed = true
							}
						}
					}
				}
			}
			if removed {
				continue
			}
		}
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("state.json ocupado: lock %s", path)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// save grava em arquivo temporário único no mesmo diretório, com fsync e troca pelo
// arquivo final. Se qualquer passo falha, o temporário é removido. No Windows, os.Rename
// substitui o arquivo existente; um leitor que tem o arquivo aberto pode atrasar a troca,
// por isso há novas tentativas. Quem chama segura o lock de arquivo (Open e Update).
func (s *Store) save(st State) error {
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.path), filepath.Base(s.path)+".*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	if err := writeSyncedFile(f, data); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	stamp, err := statOf(tmp)
	if err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := renameReplace(tmp, s.path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	s.stamp = stamp
	return nil
}

// writeSyncedFile garante permissão 0600, grava data em f, força o disco e fecha f.
func writeSyncedFile(f *os.File, data []byte) error {
	_ = f.Chmod(0o600)
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

// renameReplace troca to por from, tentando de novo por um instante se o sistema
// recusar (no Windows, um leitor com o arquivo aberto).
func renameReplace(from, to string) error {
	var err error
	for i := 0; i < 20; i++ {
		if err = os.Rename(from, to); err == nil {
			return nil
		}
		time.Sleep(5 * time.Millisecond)
	}
	return err
}

func cloneState(st State) State {
	out := st
	out.Aliases = append([]Alias(nil), st.Aliases...)
	out.Workspaces = append([]Workspace(nil), st.Workspaces...)
	out.Launchers = append([]Launcher(nil), st.Launchers...)
	out.HostKeys = append([]HostKey(nil), st.HostKeys...)
	out.WallLayouts = cloneWallLayouts(st.WallLayouts)
	out.Wall = cloneWall(st.Wall)
	if st.Tokens != nil {
		out.Tokens = make([]Token, len(st.Tokens))
		for i, t := range st.Tokens {
			if t.Revoked != nil {
				r := *t.Revoked
				t.Revoked = &r
			}
			out.Tokens[i] = t
		}
	}
	return out
}

// DefaultLaunchers são os lançadores iniciais. Cmd "" significa shell puro.
func DefaultLaunchers() []Launcher {
	return []Launcher{
		{"claude", "claude", "claude --continue"},
		{"agy", "agy", "agy --continue"},
		{"grok", "grok", "grok --continue"},
		{"shell", "", ""},
	}
}

// NewID devolve 8 caracteres hex vindos de crypto/rand.
func NewID() string {
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		panic(err) // falha do gerador de sistema é fatal
	}
	return hex.EncodeToString(b)
}

var aliasNameRe = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)

func ValidateAlias(a Alias) error {
	if !aliasNameRe.MatchString(a.Name) {
		return fmt.Errorf("nome de máquina inválido %q: use ^[a-z0-9-]{1,32}$", a.Name)
	}
	if a.User == "" {
		return errors.New("máquina sem usuário")
	}
	if a.Host == "" {
		return errors.New("máquina sem endereço")
	}
	if a.Port < 1 || a.Port > 65535 {
		return fmt.Errorf("porta inválida: %d", a.Port)
	}
	return nil
}

// ValidateWorkspace exige alias existente em st e dir absoluto no servidor (POSIX).
func ValidateWorkspace(st State, w Workspace) error {
	if _, ok := FindAlias(st, w.Alias); !ok {
		return fmt.Errorf("máquina desconhecida: %q", w.Alias)
	}
	if !path.IsAbs(w.Dir) {
		return fmt.Errorf("dir precisa ser absoluto: %q", w.Dir)
	}
	return nil
}

func FindAlias(st State, name string) (Alias, bool) {
	for _, a := range st.Aliases {
		if a.Name == name {
			return a, true
		}
	}
	return Alias{}, false
}

// SortedAliases devolve os aliases na ordem de Order. A sort é estável: aliases com o mesmo
// Order (todos 0 num state antigo) ficam na ordem da lista. Não muda st.
func SortedAliases(st State) []Alias {
	out := slices.Clone(st.Aliases)
	slices.SortStableFunc(out, func(a, b Alias) int { return cmp.Compare(a.Order, b.Order) })
	return out
}

// MoveAlias troca a posição do alias name por delta (qualquer delta ≠ 0 dentro da lista)
// e renumera Order de 0 em diante.
func MoveAlias(st *State, name string, delta int) error {
	sorted := SortedAliases(*st)
	i := slices.IndexFunc(sorted, func(a Alias) bool { return a.Name == name })
	if i < 0 {
		return fmt.Errorf("máquina não encontrada: %q", name)
	}
	moved, err := order.Move(sorted, i, delta)
	if err != nil {
		return err
	}
	for k := range moved {
		moved[k].Order = k
	}
	st.Aliases = moved
	return nil
}

// AppendAlias põe o alias no fim da lista, com Order depois do maior atual.
func AppendAlias(st *State, a Alias) {
	next := 0
	for _, have := range st.Aliases {
		if have.Order >= next {
			next = have.Order + 1
		}
	}
	a.Order = next
	st.Aliases = append(st.Aliases, a)
}

// sameAlias diz se dois aliases têm o mesmo nome e destino. A ordem não entra.
func sameAlias(a, b Alias) bool {
	return a.Name == b.Name && a.User == b.User && a.Host == b.Host && a.Port == b.Port
}

func FindWorkspace(st State, id string) (Workspace, bool) {
	for _, w := range st.Workspaces {
		if w.ID == id {
			return w, true
		}
	}
	return Workspace{}, false
}

func FindLauncher(st State, name string) (Launcher, bool) {
	for _, l := range st.Launchers {
		if l.Name == name {
			return l, true
		}
	}
	return Launcher{}, false
}

// MoveWorkspace troca a posição do workspace id por delta (-1 sobe, +1 desce)
// e renumera Order de 0 em diante.
func MoveWorkspace(st *State, id string, delta int) error {
	sort.SliceStable(st.Workspaces, func(i, j int) bool {
		return st.Workspaces[i].Order < st.Workspaces[j].Order
	})
	i := -1
	for k, w := range st.Workspaces {
		if w.ID == id {
			i = k
			break
		}
	}
	if i < 0 {
		return fmt.Errorf("projeto não encontrado: %q", id)
	}
	j := i + delta
	if j < 0 || j >= len(st.Workspaces) {
		return fmt.Errorf("movimento fora da lista: %d -> %d", i, j)
	}
	st.Workspaces[i], st.Workspaces[j] = st.Workspaces[j], st.Workspaces[i]
	for k := range st.Workspaces {
		st.Workspaces[k].Order = k
	}
	return nil
}

// exportDoc é o formato de troca: sem tokens nem chaves de host.
type exportDoc struct {
	Aliases    []Alias     `json:"aliases"`
	Workspaces []Workspace `json:"workspaces"`
	Launchers  []Launcher  `json:"launchers"`
}

func ExportJSON(st State) ([]byte, error) {
	return json.MarshalIndent(exportDoc{
		Aliases:    st.Aliases,
		Workspaces: st.Workspaces,
		Launchers:  st.Launchers,
	}, "", "  ")
}

// ImportConflictError lista os aliases do documento cujo nome já existe com outro
// destino. Nesse caso o import inteiro é recusado: nada é gravado.
type ImportConflictError struct {
	Names []string
}

func (e *ImportConflictError) Error() string {
	return "máquina já existe com outro destino: " + strings.Join(e.Names, ", ") + "; nada foi importado"
}

// CleanDir normaliza a pasta de um workspace (path.Clean): /root/app/ vira /root/app.
func CleanDir(dir string) string { return path.Clean(dir) }

// ImportJSON mescla o documento em st. Alias: se o nome já existe com outro destino,
// recusa o import inteiro (ImportConflictError); igual, não muda nada. Lançador: pelo nome,
// com a mesma regra do PUT (nome aparado, não vazio, sem repetidos). Workspace: pelo
// alias e pela pasta normalizada; se já existe, ignora; novo recebe ID novo e Order depois
// do maior atual, na ordem do documento. Se algo falhar, st não muda.
func ImportJSON(st *State, data []byte) error {
	var in exportDoc
	if err := json.Unmarshal(data, &in); err != nil {
		return err
	}
	next := cloneState(*st)

	var conflicts []string
	seen := map[string]Alias{}
	for _, a := range in.Aliases {
		if err := ValidateAlias(a); err != nil {
			return err
		}
		have, ok := FindAlias(*st, a.Name)
		if prev, dup := seen[a.Name]; dup {
			have, ok = prev, true
		}
		if ok && !sameAlias(have, a) {
			conflicts = append(conflicts, a.Name)
		}
		seen[a.Name] = a
	}
	if len(conflicts) > 0 {
		return &ImportConflictError{Names: conflicts}
	}
	for _, a := range in.Aliases {
		if _, ok := FindAlias(next, a.Name); !ok {
			AppendAlias(&next, a)
		}
	}

	names := map[string]bool{}
	for _, l := range in.Launchers {
		name := strings.TrimSpace(l.Name)
		if name == "" {
			return errors.New("lançador sem nome")
		}
		if names[name] {
			return fmt.Errorf("lançador repetido: %s", name)
		}
		names[name] = true
		l.Name = name
		next.Launchers = upsertLauncher(next.Launchers, l)
	}

	order := 0
	for _, w := range next.Workspaces {
		if w.Order >= order {
			order = w.Order + 1
		}
	}
	for _, w := range in.Workspaces {
		w.Dir = CleanDir(w.Dir)
		if exists(next.Workspaces, w.Alias, w.Dir) {
			continue
		}
		w.ID = NewID()
		w.Order = order
		order++
		if err := ValidateWorkspace(next, w); err != nil {
			return err
		}
		next.Workspaces = append(next.Workspaces, w)
	}
	*st = next
	return nil
}

func upsertLauncher(list []Launcher, l Launcher) []Launcher {
	for i := range list {
		if list[i].Name == l.Name {
			list[i] = l
			return list
		}
	}
	return append(list, l)
}

func exists(list []Workspace, alias, dir string) bool {
	for _, w := range list {
		if w.Alias == alias && CleanDir(w.Dir) == dir {
			return true
		}
	}
	return false
}
