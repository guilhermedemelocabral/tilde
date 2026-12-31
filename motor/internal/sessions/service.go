// Package sessions lista e muda as sessões pier de cada workspace nas máquinas remotas.
// O estado vem do tmux e do registro guardados em cada máquina; nada é persistido aqui.
package sessions

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"path"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"pier/internal/hosts"
	"pier/internal/order"
	"pier/internal/registry"
	"pier/internal/sshx"
	"pier/internal/status"
	"pier/internal/store"
	"pier/internal/title"
	"pier/internal/tmux"
)

// ErrNotFound indica workspace ou sessão inexistente.
var ErrNotFound = errors.New("não encontrado")

// ErrUnknownLauncher indica lançador inexistente em Create. Também é ErrNotFound.
var ErrUnknownLauncher = fmt.Errorf("lançador desconhecido: %w", ErrNotFound)

// ErrInvalidMove indica movimento impossível: fora da lista, sessão arquivada ou sessão que
// não está entre as ativas da pasta. É erro do cliente, não da máquina.
var ErrInvalidMove = errors.New("movimento inválido")

// ErrInvalidName indica nome de sessão tmux externa inválido.
var ErrInvalidName = errors.New("nome de sessão inválido")

// snapshotTimeout limita cada consulta de alias em List. Variável para os testes.
var snapshotTimeout = 5 * time.Second

// Tamanho inicial de uma sessão reaberta (Reopen não recebe tamanho).
const (
	reopenCols = 120
	reopenRows = 40
)

// snapshotMarker separa a saída do tmux do registro em SnapshotCmd.
const snapshotMarker = "--PIER--"

// hashMarker separa, em SnapshotCmd, o registro dos checksums das telas (ContentCmd).
const hashMarker = "--PIER-HASH--"

// titleMarker separa, em SnapshotCmd, os checksums dos títulos dos painéis (TitlesCmd).
const titleMarker = "--PIER-TITLE--"

// extMarker separa, em SnapshotCmd, os títulos das sessões tmux externas (ExternalListCmd).
const extMarker = "--PIER-EXT--"

// idRe aceita só ids gerados por store.NewID. Os ids vão sem aspas nos comandos tmux,
// então qualquer outro formato é rejeitado antes de chegar à máquina remota.
var idRe = regexp.MustCompile(`^[0-9a-f]{1,64}$`)

// Session é uma sessão do workspace, como a UI a mostra.
type Session struct {
	ID          string       `json:"id"`
	WorkspaceID string       `json:"workspaceId"`
	Label       string       `json:"label"`
	Cmd         string       `json:"cmd"`
	Order       int          `json:"order"`
	Archived    bool         `json:"archived"`
	State       status.State `json:"state"`
	Cols        int          `json:"cols"` // largura real da janela tmux; 0 sem painel (interrompida, arquivada)
	Rows        int          `json:"rows"` // altura real da janela tmux; 0 sem painel
	Created     time.Time    `json:"created"`
	Title       string       `json:"title"`       // título mostrado: o automático, ou o dado à mão
	TitleManual bool         `json:"titleManual"` // true: o nome foi dado à mão e o automático não o troca
	// Activity é a última vez que a tela da tarefa mudou, em RFC 3339 e UTC. Vale o horário em que o
	// conteúdo mudou; sem ele, a última saída do painel; sem nenhum dos dois, vazio. Arquivada: vazio.
	Activity string `json:"activity"`
}

// WorkspaceView é um workspace com as sessões dele. Error explica por que a lista
// está vazia quando a máquina não respondeu.
type WorkspaceView struct {
	Workspace store.Workspace `json:"workspace"`
	Sessions  []Session       `json:"sessions"`
	Archived  []Session       `json:"archived"`
	Error     string          `json:"error"`
}

// Machine é uma máquina do menu. Error explica por que a máquina não respondeu; vazio quando
// respondeu. External traz sessões tmux do socket padrão (fora do pier), quando houver.
type Machine struct {
	Alias    string                 `json:"alias"`
	Error    string                 `json:"error"`
	External []tmux.ExternalSession `json:"external,omitempty"`
}

// Listing é a resposta de List: todas as máquinas, mesmo as sem pastas, e as pastas de cada
// uma com as sessões. As pastas vêm agrupadas por máquina, na ordem das máquinas.
type Listing struct {
	Machines   []Machine       `json:"machines"`
	Workspaces []WorkspaceView `json:"workspaces"`
}

// folderRow é uma pasta de uma máquina na listagem. err explica por que ela aparece sem
// sessões (máquina fora do ar, migração que falhou); vazio quando a pasta está em dia.
type folderRow struct {
	ws  store.Workspace
	err string
}

// Service lista e muda sessões. Cache e mutações são protegidos por mu.
type Service struct {
	Store    *store.Store
	Runner   hosts.Runner
	Now      func() time.Time
	NewID    func() string
	CacheFor time.Duration
	// FoldersCache é o arquivo das últimas pastas de cada máquina (folders-cache.json). Vazio: sem
	// cache em disco; a lista só conhece as pastas que viu nesta execução.
	FoldersCache string

	loadOnce sync.Once // carrega FoldersCache no índice, uma vez (loadFolderCache)

	mu sync.Mutex
	// folderCacheLast é o último conteúdo gravado em FoldersCache; quem grava confere antes.
	folderCacheLast []byte
	// titling: máquinas com uma gravação de título em curso. Uma só por máquina (queueTitles).
	titling map[string]bool
	// titleWG espera as gravações de título em segundo plano (os testes usam; o motor não).
	titleWG sync.WaitGroup

	gen   uint64 // sobe a cada mutação; List só grava o cache se nada mudou durante a leitura
	cache Listing
	// index: id da pasta → pasta, de todas as máquinas. Refeito por máquina a cada resposta;
	// nunca alterado no lugar (quem lê copia a referência sob mu).
	index   map[string]store.Workspace
	cacheAt time.Time
	cacheOK bool
	content map[string]contentRec // por id de sessão; só List mexe nele, sob mu
	// alGen: por máquina, sobe a cada mutação de pastas dela. Uma listagem que começou com outro
	// número não grava o índice daquela máquina (a leitura dela pode ser mais velha).
	alGen map[string]uint64
	wmu   sync.Mutex // uma mutação de pastas por vez no processo (folders.go)
}

// contentRec é o que o motor sabe da tela de uma sessão: o checksum da última consulta, a
// máquina onde ela roda, quando a tela mudou pela última vez e quando a sessão foi vista pela
// última vez. Zero em changedAt = sem linha de base; zero em seenAt = nunca vista.
type contentRec struct {
	alias     string
	hash      string
	changedAt time.Time
	seenAt    time.Time
}

// SnapshotCmd lê, numa máquina, os painéis do tmux, a linha --PIER-- e o registro, a linha
// --PIER-HASH-- com o checksum da tela de cada painel pier, a linha --PIER-TITLE-- com os
// títulos dos painéis (tmux.TitlesCmd), e por fim --PIER-EXT-- com sessões tmux externas.
func SnapshotCmd() string {
	return tmux.ListCmd() + "; printf '\\n--PIER--\\n'; " + registry.ReadCmd() +
		"; printf '\\n" + hashMarker + "\\n'; " + ContentCmd() +
		"; printf '\\n" + titleMarker + "\\n'; " + tmux.TitlesCmd() +
		"; printf '\\n" + extMarker + "\\n'; " + tmux.ExternalListCmd()
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) newID() string {
	if s.NewID != nil {
		return s.NewID()
	}
	return store.NewID()
}

// Invalidate descarta o cache da listagem. Quem muda o que a listagem mostra fora deste pacote (as
// rotas de máquinas: mover, criar, apagar, importar) chama isto, para que a próxima listagem releia.
func (s *Service) Invalidate() {
	s.invalidate()
}

// invalidate descarta o cache. Toda mutação chama isto, com sucesso ou não.
func (s *Service) invalidate() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gen++
	s.cache = Listing{}
	s.cacheOK = false
}

// List devolve as máquinas do store (todas, na ordem delas) e as pastas de cada uma, com as
// sessões. Cada máquina é consultada em paralelo, com timeout próprio; uma fora do ar não
// atrasa as outras. As pastas legadas de quem respondeu passam para o registro dela antes.
func (s *Service) List(ctx context.Context) (Listing, error) {
	s.loadFolderCache()
	s.mu.Lock()
	now := s.now()
	if s.cacheOK && now.Sub(s.cacheAt) < s.CacheFor {
		out := cloneListing(s.cache)
		s.mu.Unlock()
		return out, nil
	}
	gen := s.gen
	start := maps.Clone(s.alGen)
	s.mu.Unlock()

	st := s.Store.Get()
	aliases := store.SortedAliases(st)
	snaps := s.snapshots(ctx, aliases)
	if err := ctx.Err(); err != nil {
		return Listing{}, err
	}
	states := readStates(snaps)
	migErrs := s.migrate(ctx, st, aliases, states)
	now = s.now()
	changed := s.observeContent(now, states)
	shown, writes := autoTitles(st, aliases, states)

	s.mu.Lock()
	known := s.index
	s.mu.Unlock()
	listing, index := buildListing(st, aliases, states, migErrs, known, changed, shown, now)
	s.queueTitles(writes)

	s.mu.Lock()
	s.index = s.mergeIndex(aliases, index, start)
	s.saveFolderCacheLocked()
	if s.gen == gen && s.CacheFor > 0 {
		s.cache, s.cacheAt, s.cacheOK = cloneListing(listing), s.now(), true
	}
	s.mu.Unlock()
	return listing, nil
}

// titleWrite é um título automático novo para gravar numa sessão.
type titleWrite struct{ id, title string }

// autoTitles tira o título automático de cada sessão ativa com painel que não tem nome dado à
// mão (ver title.Clean). shown tem, por id de sessão, o título a mostrar, só quando o automático
// serve: painel sem título, ou título recusado, não entra e a sessão mostra o que já tem
// guardado. writes, por máquina, são os títulos que diferem do guardado.
func autoTitles(st store.State, aliases []store.Alias, states map[string]aliasState) (shown map[string]string, writes map[string][]titleWrite) {
	shown = map[string]string{}
	writes = map[string][]titleWrite{}
	launchers := launcherNames(st)
	for _, a := range aliases {
		state := states[a.Name]
		if state.err != "" {
			continue
		}
		for _, e := range state.reg.Sessions {
			if e.Archived || e.TitleManual {
				continue
			}
			name := tmux.SessionName(e.ID)
			_, pane := state.panes[name]
			pt, hasTitle := state.titles[name]
			if !pane || !hasTitle {
				continue // sem painel ou sem linha de título: nenhuma informação nova
			}
			got, ok := title.Clean(pt.Title, titleIgnore(e, pt, launchers, state.reg.Folders))
			if !ok {
				continue
			}
			shown[e.ID] = got
			if got != e.Title {
				writes[a.Name] = append(writes[a.Name], titleWrite{id: e.ID, title: got})
			}
		}
	}
	return shown, writes
}

// titleIgnore são os nomes que não servem de título para a sessão: a máquina (o padrão do tmux),
// o rótulo, o comando dela, os dos lançadores, o último nome do caminho da pasta da sessão (um
// programa põe o nome da pasta no título, ex.: "loja-bak") e os rótulos das pastas com esse caminho.
func titleIgnore(e registry.Entry, pt tmux.PaneTitle, launchers []string, folders []registry.Folder) []string {
	out := append([]string{pt.Host, pt.HostShort, e.Label, cmdName(e.Cmd)}, launchers...)
	if e.Dir != "" {
		out = append(out, path.Base(e.Dir))
	}
	for _, fo := range folders {
		if fo.Dir == e.Dir {
			out = append(out, fo.Label)
		}
	}
	return out
}

// launcherNames são o nome e o programa de cada lançador do store, para titleIgnore.
func launcherNames(st store.State) []string {
	var out []string
	for _, l := range st.Launchers {
		out = append(out, l.Name, cmdName(l.Cmd))
	}
	return out
}

// cmdName é o programa de um comando: a primeira palavra, sem o caminho. "" se o comando é vazio.
func cmdName(cmd string) string {
	f := strings.Fields(cmd)
	if len(f) == 0 {
		return ""
	}
	return path.Base(f[0])
}

// queueTitles manda os títulos automáticos novos para gravação em segundo plano, uma goroutine por
// máquina. Só uma gravação por máquina está em curso: se já há uma, esta listagem não grava nela (a
// próxima listagem compara de novo). Assim uma máquina que trava na gravação não atrasa a lista, e a
// resposta já mostra o título novo, gravado ou não.
func (s *Service) queueTitles(writes map[string][]titleWrite) {
	for alias, ws := range writes {
		s.mu.Lock()
		if s.titling == nil {
			s.titling = map[string]bool{}
		}
		if s.titling[alias] {
			s.mu.Unlock()
			continue
		}
		s.titling[alias] = true
		s.mu.Unlock()
		s.titleWG.Add(1)
		go func(alias string, ws []titleWrite) {
			defer s.titleWG.Done()
			defer func() {
				s.mu.Lock()
				delete(s.titling, alias)
				s.mu.Unlock()
			}()
			s.writeTitles(alias, ws)
		}(alias, ws)
	}
}

// writeTitles grava, numa máquina, os títulos automáticos dados, com o prazo snapshotTimeout. Não
// usa o contexto da requisição: a gravação segue mesmo se quem pediu a lista já foi embora. A
// gravação relê o registro e só troca o que ainda é automático e diferente; nada a mudar não grava.
// Erro é ignorado: a resposta já mostra o título novo.
func (s *Service) writeTitles(alias string, ws []titleWrite) {
	want := make(map[string]string, len(ws))
	for _, w := range ws {
		want[w.id] = w.title
	}
	cctx, cancel := context.WithTimeout(context.Background(), snapshotTimeout)
	defer cancel()
	_ = registry.Modify(cctx, s.Runner, alias, func(f *registry.File) error {
		changed := false
		for i := range f.Sessions {
			e := &f.Sessions[i]
			t, ok := want[e.ID]
			if !ok || e.Archived || e.TitleManual || e.Title == t {
				continue
			}
			e.Title, changed = t, true
		}
		if !changed {
			return registry.ErrNoChange
		}
		return nil
	})
}

// SetTitle dá à sessão um título à mão: ele vale e o automático para de trocá-lo. Título vazio
// volta ao automático (o próximo List mostra o do painel). Quem chama confere o texto.
func (s *Service) SetTitle(ctx context.Context, wsID, id, t string) error {
	defer s.invalidate()
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return err
	}
	return registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		i := entryIndex(f.Sessions, id, ws.Dir)
		if i < 0 {
			return notFound(nounTask, id)
		}
		e := &f.Sessions[i]
		e.Title, e.TitleManual = t, t != ""
		return nil
	})
}

type snapshot struct {
	out []byte
	err error
}

// snapshots roda SnapshotCmd em cada máquina do store, em paralelo.
func (s *Service) snapshots(ctx context.Context, aliases []store.Alias) map[string]snapshot {
	res := make(map[string]snapshot, len(aliases))
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, a := range aliases {
		wg.Add(1)
		go func(alias string) {
			defer wg.Done()
			cctx, cancel := context.WithTimeout(ctx, snapshotTimeout)
			defer cancel()
			out, err := s.Runner.Run(cctx, alias, SnapshotCmd(), nil)
			mu.Lock()
			res[alias] = snapshot{out: out, err: err}
			mu.Unlock()
		}(a.Name)
	}
	wg.Wait()
	return res
}

// migrate passa, para cada máquina que respondeu e tem pastas legadas em st.Workspaces, essas
// pastas para o registro dela, com um Modify só. As máquinas são tratadas em paralelo, cada
// uma com o prazo snapshotTimeout: uma que responde e depois trava não segura as outras nem a
// listagem. Com sucesso, tira as legadas do store e põe o registro gravado na leitura da
// máquina. Devolve, por alias, o motivo de a migração ter falhado; quem não falhou (ou não
// tinha o que migrar) não aparece. Falha não derruba a listagem. Cada máquina entra no wmu uma
// de cada vez: com legadas em todas, a listagem gasta até N × snapshotTimeout no pior caso.
func (s *Service) migrate(ctx context.Context, st store.State, aliases []store.Alias, states map[string]aliasState) map[string]string {
	// Toda a leitura de states acontece aqui, antes de qualquer goroutine. As goroutines só
	// usam as cópias de job e gravam o resultado num mapa sob mu.
	type job struct {
		alias string
		state aliasState
	}
	var jobs []job
	for _, a := range aliases {
		state := states[a.Name]
		if state.err != "" || len(legacyOf(st, a.Name)) == 0 {
			continue
		}
		jobs = append(jobs, job{alias: a.Name, state: state})
	}

	type result struct {
		out registry.File
		err error
		ran bool // false: nada restava de legado quando a goroutine chegou ao wmu
	}
	var mu sync.Mutex
	results := make(map[string]result, len(jobs))
	var wg sync.WaitGroup
	for _, jb := range jobs {
		wg.Add(1)
		go func(jb job) {
			defer wg.Done()
			// O store é relido sob wmu, o mesmo que as mudanças de pasta usam: uma exclusão
			// ou troca que já passou não volta pela legada que esta listagem leu antes.
			s.wmu.Lock()
			var r result
			if legacy := legacyOf(s.Store.Get(), jb.alias); len(legacy) > 0 {
				r.out, r.err = s.migrateOne(ctx, jb.alias, legacy)
				r.ran = true
			}
			s.wmu.Unlock()
			mu.Lock()
			results[jb.alias] = r
			mu.Unlock()
		}(jb)
	}
	wg.Wait()

	// Depois do Wait só esta goroutine mexe em states e nos resultados.
	fails := map[string]string{}
	for _, jb := range jobs {
		r := results[jb.alias]
		if !r.ran {
			continue
		}
		if r.err != nil {
			fails[jb.alias] = "migração das pastas falhou: " + r.err.Error()
			continue
		}
		state := jb.state
		state.reg = r.out
		states[jb.alias] = state
	}
	return fails
}

// migrateOne grava as pastas legadas no registro de uma máquina, com prazo próprio, e tira as
// legadas do store. Devolve o registro como ficou.
func (s *Service) migrateOne(ctx context.Context, alias string, legacy []store.Workspace) (registry.File, error) {
	legacy = relabelHome(alias, legacy)
	cctx, cancel := context.WithTimeout(ctx, snapshotTimeout)
	defer cancel()
	var out registry.File
	err := registry.Modify(cctx, s.Runner, alias, func(f *registry.File) error {
		changed := s.mergeFolders(f, legacy)
		out = *f
		if !changed {
			return registry.ErrNoChange
		}
		return nil
	})
	if err != nil {
		return registry.File{}, err
	}
	ids := map[string]bool{}
	for _, w := range legacy {
		ids[w.ID] = true
	}
	// Se esta gravação falhar, a pasta já está no registro da máquina: a próxima listagem
	// tira a legada (a pasta de mesmo Dir não aparece duplicada).
	_ = s.Store.Update(func(next *store.State) error {
		next.Workspaces = slices.DeleteFunc(next.Workspaces, func(w store.Workspace) bool { return ids[w.ID] })
		return nil
	})
	return out, nil
}

// relabelHome põe "~" na pasta de início: a legada cujo rótulo é o nome da própria máquina (spec §4.3).
// Vale só para as legadas; pasta que já está no registro mantém o rótulo que tem.
func relabelHome(alias string, legacy []store.Workspace) []store.Workspace {
	out := make([]store.Workspace, len(legacy))
	for i, w := range legacy {
		out[i] = relabelWS(w)
	}
	return out
}

// relabelWS é a pasta legada com o rótulo de pasta de início, quando for o caso (ver relabelHome).
func relabelWS(w store.Workspace) store.Workspace {
	if strings.EqualFold(w.Label, w.Alias) {
		w.Label = "~"
	}
	return w
}

// legacyOf são as pastas legadas (em st.Workspaces) de uma máquina, na ordem delas.
func legacyOf(st store.State, alias string) []store.Workspace {
	var out []store.Workspace
	for _, w := range st.Workspaces {
		if w.Alias == alias {
			out = append(out, w)
		}
	}
	slices.SortStableFunc(out, func(a, b store.Workspace) int { return cmp.Compare(a.Order, b.Order) })
	return out
}

// mergeFolders acrescenta ao arquivo as pastas legadas que ele ainda não tem (mesmo Dir = já
// existe, não duplica). Mantém o ID legado, a menos que outra pasta do arquivo já use esse ID.
// A Order vai depois da maior existente, na ordem legada. Devolve se mudou algo.
func (s *Service) mergeFolders(f *registry.File, legacy []store.Workspace) bool {
	used := map[string]bool{}
	next := 0
	for _, fo := range f.Folders {
		used[fo.ID] = true
		if fo.Order >= next {
			next = fo.Order + 1
		}
	}
	changed := false
	for _, w := range legacy {
		if slices.ContainsFunc(f.Folders, func(fo registry.Folder) bool { return fo.Dir == w.Dir }) {
			continue
		}
		id := w.ID
		for used[id] {
			id = s.newID()
		}
		used[id] = true
		f.Folders = append(f.Folders, registry.Folder{ID: id, Label: w.Label, Dir: w.Dir, Order: next})
		next++
		changed = true
	}
	return changed
}

// buildListing monta a listagem por máquina e o índice novo. Máquina que respondeu traz as
// pastas do arquivo dela. Máquina que não respondeu mantém as pastas que o índice já conhecia,
// mais as legadas do store. Pastas de uma máquina saem na ordem Order, e por id no empate.
func buildListing(st store.State, aliases []store.Alias, states map[string]aliasState, migErrs map[string]string, known map[string]store.Workspace, changed map[string]time.Time, shown map[string]string, now time.Time) (Listing, map[string]store.Workspace) {
	out := Listing{Machines: []Machine{}, Workspaces: []WorkspaceView{}}
	index := map[string]store.Workspace{}
	for _, a := range aliases {
		state := states[a.Name]
		var rows []folderRow
		if state.err != "" {
			rows = offlineRows(a.Name, st, known, state.err)
		} else {
			rows = answeredRows(a.Name, st, state.reg, migErrs[a.Name])
		}
		out.Machines = append(out.Machines, Machine{Alias: a.Name, Error: state.err, External: state.external})
		slices.SortStableFunc(rows, func(x, y folderRow) int {
			return cmp.Or(cmp.Compare(x.ws.Order, y.ws.Order), strings.Compare(x.ws.ID, y.ws.ID))
		})
		for _, r := range rows {
			index[r.ws.ID] = r.ws
			out.Workspaces = append(out.Workspaces, buildView(r, state, changed, shown, now))
		}
	}
	return out, index
}

// offlineRows são as pastas de uma máquina que não respondeu: as que o índice já conhecia e as
// legadas do store que não têm pasta conhecida com o mesmo Dir.
func offlineRows(alias string, st store.State, known map[string]store.Workspace, errText string) []folderRow {
	var rows []folderRow
	seen := map[string]bool{}
	for _, ws := range known {
		if ws.Alias == alias {
			rows = append(rows, folderRow{ws: ws, err: errText})
			seen[ws.Dir] = true
		}
	}
	for _, w := range st.Workspaces {
		if w.Alias == alias && !seen[w.Dir] {
			rows = append(rows, folderRow{ws: relabelWS(w), err: errText})
			seen[w.Dir] = true
		}
	}
	return rows
}

// answeredRows são as pastas de uma máquina que respondeu: as do arquivo dela e, se a migração
// falhou, as legadas que o arquivo não tem, com o motivo da falha.
func answeredRows(alias string, st store.State, f registry.File, migErr string) []folderRow {
	var rows []folderRow
	for _, fo := range f.Folders {
		rows = append(rows, folderRow{ws: store.Workspace{ID: fo.ID, Label: fo.Label, Alias: alias, Dir: fo.Dir, Order: fo.Order}})
	}
	for _, w := range st.Workspaces {
		if w.Alias == alias && !slices.ContainsFunc(f.Folders, func(fo registry.Folder) bool { return fo.Dir == w.Dir }) {
			rows = append(rows, folderRow{ws: relabelWS(w), err: migErr})
		}
	}
	return rows
}

// buildView monta a pasta com as sessões dela, pela leitura da máquina.
func buildView(r folderRow, state aliasState, changed map[string]time.Time, shown map[string]string, now time.Time) WorkspaceView {
	w := r.ws
	v := WorkspaceView{Workspace: w, Sessions: []Session{}, Archived: []Session{}}
	if r.err != "" {
		v.Error = r.err
		return v
	}
	for _, e := range state.reg.Sessions {
		if e.Dir != w.Dir {
			continue
		}
		ss := Session{
			ID: e.ID, WorkspaceID: w.ID, Label: e.Label, Cmd: e.Cmd,
			Order: e.Order, Archived: e.Archived, Created: e.Created,
			Title: e.Title, TitleManual: e.TitleManual,
		}
		if t, ok := shown[e.ID]; ok {
			ss.Title = t // o automático desta listagem, já gravado ou a gravar
		}
		if e.Archived {
			v.Archived = append(v.Archived, ss)
			continue
		}
		var pane *tmux.Pane
		if p, ok := state.panes[tmux.SessionName(e.ID)]; ok {
			pane = &p
		}
		ss.State = status.ClassifyActivity(now, pane, changed[e.ID])
		ss.Activity = activityAt(changed[e.ID], pane)
		if pane != nil {
			ss.Cols, ss.Rows = pane.Cols, pane.Rows
		}
		v.Sessions = append(v.Sessions, ss)
	}
	sort.SliceStable(v.Sessions, func(a, b int) bool { return v.Sessions[a].Order < v.Sessions[b].Order })
	sort.SliceStable(v.Archived, func(a, b int) bool { return v.Archived[a].Created.After(v.Archived[b].Created) })
	return v
}

// activityAt é o valor de Session.Activity: o horário em que o conteúdo da tela mudou, se o motor o
// mediu; senão a última saída do painel (window_activity do tmux); senão vazio. A tela vem primeiro
// porque o agy redesenha o mesmo quadro parado e atualiza o window_activity sem mudar nada.
func activityAt(contentChangedAt time.Time, pane *tmux.Pane) string {
	switch {
	case !contentChangedAt.IsZero():
		return contentChangedAt.UTC().Format(time.RFC3339)
	case pane != nil && !pane.Activity.IsZero():
		return pane.Activity.UTC().Format(time.RFC3339)
	}
	return ""
}

// splitSnapshot separa a saída de SnapshotCmd em painéis, registro, checksums, títulos e
// sessões externas. As seções de títulos (--PIER-TITLE--) e externas (--PIER-EXT--) são
// opcionais: quando ausentes, voltam vazias sem erro.
func splitSnapshot(out []byte) (list, reg, hash, titles, ext []byte, err error) {
	s := string(out)
	sep := "\n" + hashMarker + "\n"
	i := strings.Index(s, sep)
	if i < 0 {
		return nil, nil, nil, nil, nil, errors.New("marcador " + hashMarker + " ausente")
	}
	list, reg, err = splitListReg(s[:i])
	rest := s[i+len(sep):]
	tsep := "\n" + titleMarker + "\n"
	esep := "\n" + extMarker + "\n"
	if j := strings.Index(rest, tsep); j >= 0 {
		after := rest[j+len(tsep):]
		if k := strings.LastIndex(after, esep); k >= 0 {
			return list, reg, []byte(rest[:j]), []byte(after[:k]), []byte(after[k+len(esep):]), err
		}
		return list, reg, []byte(rest[:j]), []byte(after), nil, err
	}
	if k := strings.LastIndex(rest, esep); k >= 0 {
		return list, reg, []byte(rest[:k]), nil, []byte(rest[k+len(esep):]), err
	}
	return list, reg, []byte(rest), nil, nil, err
}

// splitListReg separa a parte de painéis e de registro, pelo marcador --PIER--.
func splitListReg(s string) (list, reg []byte, err error) {
	head := snapshotMarker + "\n"
	if strings.HasPrefix(s, head) {
		return nil, []byte(s[len(head):]), nil
	}
	i := strings.Index(s, "\n"+head)
	if i < 0 {
		return nil, nil, errors.New("marcador --PIER-- ausente")
	}
	return []byte(s[:i]), []byte(s[i+1+len(head):]), nil
}

// SnapshotHashes devolve, de uma saída de SnapshotCmd, o checksum da tela de cada painel pier
// (por nome da sessão tmux).
func SnapshotHashes(out []byte) (map[string]string, error) {
	_, _, hash, _, _, err := splitSnapshot(out)
	if err != nil {
		return nil, err
	}
	return parseContent(hash), nil
}

// aliasState é o que uma máquina respondeu, já lido.
type aliasState struct {
	panes    map[string]tmux.Pane      // por nome da sessão tmux
	hashes   map[string]string         // checksum da tela, por nome da sessão tmux
	titles   map[string]tmux.PaneTitle // título e host do painel, por nome da sessão tmux
	external []tmux.ExternalSession    // sessões tmux externas (socket padrão)
	reg      registry.File
	err      string
}

func readAlias(alias string, snap snapshot) aliasState {
	if snap.err != nil {
		return aliasState{err: "sem conexão: " + sshx.Classify(snap.err)}
	}
	list, raw, hash, titles, ext, err := splitSnapshot(snap.out)
	if err != nil {
		return aliasState{err: "saída inválida de " + alias + ": " + err.Error()}
	}
	panes, err := tmux.ParseList(list)
	if errors.Is(err, tmux.ErrNoTmux) {
		return aliasState{err: "tmux não instalado em " + alias + ": sudo apt-get install -y tmux"}
	}
	if err != nil {
		return aliasState{err: "saída inválida de " + alias + ": " + err.Error()}
	}
	hashes := parseContent(hash)
	reg, err := registry.Parse(raw)
	if err != nil {
		return aliasState{err: "registro inválido em " + alias + ": " + err.Error()}
	}
	byName := make(map[string]tmux.Pane, len(panes))
	for _, p := range panes {
		byName[p.Session] = p
	}
	return aliasState{
		panes:    byName,
		hashes:   hashes,
		titles:   tmux.ParseTitles(titles),
		external: tmux.ParseExternalList(ext),
		reg:      reg,
	}
}

// readStates lê a resposta de cada alias consultado.
func readStates(snaps map[string]snapshot) map[string]aliasState {
	states := make(map[string]aliasState, len(snaps))
	for alias, snap := range snaps {
		states[alias] = readAlias(alias, snap)
	}
	return states
}

// observeContent compara a tela de cada sessão com a consulta anterior e guarda quando ela
// mudou. Máquina que não respondeu mantém a linha de base; sessão que sumiu sai do serviço.
// Devolve, por id de sessão, quando a tela mudou pela última vez (zero = sem linha de base).
func (s *Service) observeContent(now time.Time, states map[string]aliasState) map[string]time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.content == nil {
		s.content = map[string]contentRec{}
	}
	changed := map[string]time.Time{}
	live := map[string]bool{}
	for alias, st := range states {
		if st.err != "" {
			continue
		}
		for _, e := range st.reg.Sessions {
			if e.Archived {
				continue
			}
			h, ok := st.hashes[tmux.SessionName(e.ID)]
			if !ok {
				continue
			}
			rec, seen := s.content[e.ID]
			switch {
			case !seen:
				rec = contentRec{hash: h} // primeira consulta: a linha de base não diz quando mudou
			case rec.hash != h:
				// A mudança aconteceu entre a consulta anterior e esta. Se a anterior foi há
				// pouco, a mudança é contada desde ela: assim o "parado" aparece no tempo certo,
				// mesmo com consultas a cada 2 s. Consulta antiga demais não dá essa garantia.
				rec.hash = h
				if !rec.seenAt.IsZero() && now.Sub(rec.seenAt) <= status.WorkingWindow {
					rec.changedAt = rec.seenAt
				} else {
					rec.changedAt = now
				}
			}
			rec.seenAt = now
			rec.alias = alias
			s.content[e.ID] = rec
			changed[e.ID] = rec.changedAt
			live[e.ID] = true
		}
	}
	for id, rec := range s.content {
		if st, known := states[rec.alias]; known && st.err != "" {
			continue
		}
		if !live[id] {
			delete(s.content, id)
		}
	}
	return changed
}

// markChanged põe a sessão como em mudança desde at: ela acabou de ser criada ou reaberta, e a
// tela ainda vai mudar. O hash vazio faz a próxima consulta registrar essa mudança.
func (s *Service) markChanged(alias, id string, at time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.content == nil {
		s.content = map[string]contentRec{}
	}
	s.content[id] = contentRec{alias: alias, changedAt: at}
}

// cloneListing copia as listas, para que quem recebe não altere o cache.
func cloneListing(in Listing) Listing {
	machines := make([]Machine, len(in.Machines))
	for i, m := range in.Machines {
		if len(m.External) > 0 {
			m.External = append([]tmux.ExternalSession(nil), m.External...)
		}
		machines[i] = m
	}
	out := Listing{Machines: machines, Workspaces: make([]WorkspaceView, len(in.Workspaces))}
	for i, v := range in.Workspaces {
		v.Sessions = append([]Session{}, v.Sessions...)
		v.Archived = append([]Session{}, v.Archived...)
		out.Workspaces[i] = v
	}
	return out
}

// Create abre uma sessão nova com o lançador no workspace. Se o tmux falhar, a
// entrada do registro é removida e o erro volta para quem chamou.
func (s *Service) Create(ctx context.Context, wsID, launcher string, cols, rows int) (Session, error) {
	defer s.invalidate()
	ws, err := s.lookupFolder(ctx, wsID)
	if err != nil {
		return Session{}, err
	}
	st := s.Store.Get()
	l := store.Launcher{Name: "shell"} // "" é shell puro, mesmo sem o lançador na lista
	if launcher != "" {
		var found bool
		if l, found = store.FindLauncher(st, launcher); !found {
			return Session{}, fmt.Errorf("%q: %w", launcher, ErrUnknownLauncher)
		}
	}

	id := s.newID()
	created := s.now()
	var entry registry.Entry
	err = registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		entry = registry.Entry{
			ID: id, Dir: ws.Dir, Cmd: l.Cmd, Resume: l.Resume,
			Label:   freeLabel(f.Sessions, ws.Dir, l.Name, ""),
			Order:   nextOrder(f.Sessions, ws.Dir),
			Created: created,
		}
		f.Sessions = append(f.Sessions, entry)
		return nil
	})
	if err != nil {
		return Session{}, err
	}

	if _, err := s.Runner.Run(ctx, ws.Alias, tmux.NewSessionCmd(id, ws.Dir, cols, rows), nil); err != nil {
		return Session{}, s.undoCreate(ctx, ws.Alias, id, err)
	}
	s.markChanged(ws.Alias, id, s.now())
	if l.Cmd != "" {
		if _, err := s.Runner.Run(ctx, ws.Alias, tmux.SendTextCmd(id, l.Cmd), nil); err != nil {
			return Session{}, s.undoCreate(ctx, ws.Alias, id, err)
		}
	}

	state := status.Working
	if l.Cmd == "" {
		state = status.Shell
	}
	return Session{
		ID: id, WorkspaceID: ws.ID, Label: entry.Label, Cmd: l.Cmd,
		Order: entry.Order, State: state, Created: created,
	}, nil
}

// SetHarness grava na entrada da sessão o rótulo livre do lançador, o Cmd e o Resume dele.
// Não digita nada: quem digita é a tela, pelo WebSocket. Shell ("" ou lançador sem Cmd)
// não é harness e vira ErrUnknownLauncher antes de qualquer escrita.
func (s *Service) SetHarness(ctx context.Context, wsID, id, launcher string) error {
	defer s.invalidate()
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return err
	}
	l, found := store.FindLauncher(s.Store.Get(), launcher)
	if !found || l.Cmd == "" {
		return fmt.Errorf("%q: %w", launcher, ErrUnknownLauncher)
	}
	return registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		i := entryIndex(f.Sessions, id, ws.Dir)
		if i < 0 || f.Sessions[i].Archived {
			return notFound(nounTask, id)
		}
		e := &f.Sessions[i]
		e.Label = freeLabel(f.Sessions, ws.Dir, l.Name, id)
		e.Cmd = l.Cmd
		e.Resume = l.Resume
		return nil
	})
}

// Archive encerra o painel e marca a sessão como arquivada.
func (s *Service) Archive(ctx context.Context, wsID, id string) error {
	defer s.invalidate()
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return err
	}
	if err := s.requireEntry(ctx, ws, id); err != nil {
		return err
	}
	if err := s.kill(ctx, ws.Alias, id); err != nil {
		return err
	}
	return registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		i := entryIndex(f.Sessions, id, ws.Dir)
		if i < 0 {
			return notFound(nounTask, id)
		}
		f.Sessions[i].Archived = true
		return nil
	})
}

// Reopen tira a sessão do arquivo, abre o painel de novo e manda o comando de retomada
// (Resume; se vazio, Cmd). Se o tmux falhar, a sessão fica desarquivada e aparece como
// interrompida.
func (s *Service) Reopen(ctx context.Context, wsID, id string) error {
	defer s.invalidate()
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return err
	}
	var entry registry.Entry
	err = registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		i := entryIndex(f.Sessions, id, ws.Dir)
		if i < 0 {
			return notFound(nounTask, id)
		}
		f.Sessions[i].Archived = false
		entry = f.Sessions[i]
		return nil
	})
	if err != nil {
		return err
	}
	if _, err := s.Runner.Run(ctx, ws.Alias, tmux.NewSessionCmd(id, ws.Dir, reopenCols, reopenRows), nil); err != nil {
		return err
	}
	s.markChanged(ws.Alias, id, s.now())
	text := entry.Resume
	if text == "" {
		text = entry.Cmd
	}
	if text == "" {
		return nil
	}
	_, err = s.Runner.Run(ctx, ws.Alias, tmux.SendTextCmd(id, text), nil)
	return err
}

// End encerra o painel e remove a sessão do registro.
func (s *Service) End(ctx context.Context, wsID, id string) error {
	defer s.invalidate()
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return err
	}
	if err := s.requireEntry(ctx, ws, id); err != nil {
		return err
	}
	if err := s.kill(ctx, ws.Alias, id); err != nil {
		return err
	}
	return registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		i := entryIndex(f.Sessions, id, ws.Dir)
		if i < 0 {
			return notFound(nounTask, id)
		}
		f.Sessions = slices.Delete(f.Sessions, i, i+1)
		return nil
	})
}

// Move leva a sessão para a posição + delta entre as sessões ativas do mesmo workspace
// (qualquer delta ≠ 0 dentro da lista), e renumera Order dessas sessões de 0 em diante.
func (s *Service) Move(ctx context.Context, wsID, id string, delta int) error {
	defer s.invalidate()
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return err
	}
	return registry.Modify(ctx, s.Runner, ws.Alias, func(f *registry.File) error {
		i := entryIndex(f.Sessions, id, ws.Dir)
		if i < 0 {
			return fmt.Errorf("tarefa %q não está entre as ativas desta pasta: %w", id, ErrInvalidMove)
		}
		if f.Sessions[i].Archived {
			return fmt.Errorf("tarefa arquivada não muda de ordem: %w", ErrInvalidMove)
		}
		var active []int // índices em f.Sessions das ativas do workspace
		for k, e := range f.Sessions {
			if e.Dir == ws.Dir && !e.Archived {
				active = append(active, k)
			}
		}
		sort.SliceStable(active, func(a, b int) bool {
			return f.Sessions[active[a]].Order < f.Sessions[active[b]].Order
		})
		pos := slices.Index(active, i)
		if pos < 0 {
			return fmt.Errorf("tarefa %q não está entre as ativas desta pasta: %w", id, ErrInvalidMove)
		}
		moved, err := order.Move(active, pos, delta)
		if err != nil {
			return fmt.Errorf("%v: %w", err, ErrInvalidMove)
		}
		for k, idx := range moved {
			f.Sessions[idx].Order = k
		}
		return nil
	})
}

// Attach devolve o alias e o comando que abre o terminal da sessão. Só consulta as máquinas
// se a pasta não está no índice (ver lookupFolder); não confere se a sessão existe.
func (s *Service) Attach(ctx context.Context, wsID, id string, ignoreSize bool) (alias, cmd string, err error) {
	ws, err := s.lookup(ctx, wsID, id)
	if err != nil {
		return "", "", err
	}
	return ws.Alias, tmux.AttachCmd(id, ignoreSize), nil
}

// AttachExternal devolve o alias e o comando que abre uma sessão tmux externa (socket padrão).
func (s *Service) AttachExternal(ctx context.Context, alias, name string) (string, string, error) {
	if !tmux.ValidExternalName(name) {
		return "", "", fmt.Errorf("%q: %w", name, ErrInvalidName)
	}
	if _, ok := store.FindAlias(s.Store.Get(), alias); !ok {
		return "", "", notFound(nounMachine, alias)
	}
	return alias, tmux.AttachExternalCmd(name), nil
}

// lookup valida o id da sessão e acha a pasta do workspace (ver lookupFolder). O id é
// validado antes de qualquer chamada remota.
func (s *Service) lookup(ctx context.Context, wsID, id string) (store.Workspace, error) {
	if !idRe.MatchString(id) {
		return store.Workspace{}, notFound(nounTask, id)
	}
	return s.lookupFolder(ctx, wsID)
}

// indexed devolve a pasta com esse id, se o índice a conhece.
func (s *Service) indexed(wsID string) (store.Workspace, bool) {
	s.loadFolderCache()
	s.mu.Lock()
	defer s.mu.Unlock()
	ws, ok := s.index[wsID]
	return ws, ok
}

// lookupFolder acha a pasta pelo id no índice. Se ela não está, descarta o cache e lista as
// máquinas uma vez (o que refaz o índice), e procura de novo. Sem pasta: ErrNotFound.
func (s *Service) lookupFolder(ctx context.Context, wsID string) (store.Workspace, error) {
	if ws, ok := s.indexed(wsID); ok {
		return ws, nil
	}
	s.invalidate()
	if _, err := s.List(ctx); err != nil {
		return store.Workspace{}, err
	}
	if ws, ok := s.indexed(wsID); ok {
		return ws, nil
	}
	return store.Workspace{}, notFound(nounProject, wsID)
}

// requireEntry confere, lendo o registro, que a sessão existe no workspace. Vem antes de
// matar o painel, para que um id de outro workspace não derrube a sessão alheia.
func (s *Service) requireEntry(ctx context.Context, ws store.Workspace, id string) error {
	raw, err := s.Runner.Run(ctx, ws.Alias, registry.ReadCmd(), nil)
	if err != nil {
		return err
	}
	f, err := registry.Parse(raw)
	if err != nil {
		return err
	}
	if entryIndex(f.Sessions, id, ws.Dir) < 0 {
		return notFound(nounTask, id)
	}
	return nil
}

// kill encerra o painel. Painel já inexistente não é erro.
func (s *Service) kill(ctx context.Context, alias, id string) error {
	_, err := s.Runner.Run(ctx, alias, tmux.KillCmd(id), nil)
	if err != nil && !tmux.IsNoSession(err) {
		return err
	}
	return nil
}

// undoCreate desfaz Create depois de uma falha do tmux: mata o painel (melhor esforço)
// e tira a entrada do registro. Devolve a causa, com a falha do desfazer junto se houver.
// Usa contexto que sobrevive a cancelamento, para o desfazer rodar mesmo se quem chamou desistiu.
func (s *Service) undoCreate(ctx context.Context, alias, id string, cause error) error {
	cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), snapshotTimeout)
	defer cancel()
	_ = s.kill(cctx, alias, id)
	if rerr := s.removeEntry(cctx, alias, id); rerr != nil {
		return fmt.Errorf("%w; além disso, não consegui remover a entrada: %v", cause, rerr)
	}
	return cause
}

// removeEntry tira a entrada do registro.
func (s *Service) removeEntry(ctx context.Context, alias, id string) error {
	return registry.Modify(ctx, s.Runner, alias, func(f *registry.File) error {
		f.Sessions = slices.DeleteFunc(f.Sessions, func(e registry.Entry) bool { return e.ID == id })
		return nil
	})
}

func entryIndex(list []registry.Entry, id, dir string) int {
	for i, e := range list {
		if e.ID == id && e.Dir == dir {
			return i
		}
	}
	return -1
}

// freeLabel devolve base, ou base com o menor número a partir de 2 que não esteja em uso
// por uma sessão ativa da mesma pasta. A sessão skipID não conta como em uso (SetHarness
// regrava o próprio rótulo).
func freeLabel(list []registry.Entry, dir, base, skipID string) string {
	taken := func(label string) bool {
		for _, e := range list {
			if e.ID != skipID && e.Dir == dir && !e.Archived && e.Label == label {
				return true
			}
		}
		return false
	}
	if !taken(base) {
		return base
	}
	for n := 2; ; n++ {
		if c := fmt.Sprintf("%s %d", base, n); !taken(c) {
			return c
		}
	}
}

// nextOrder devolve uma posição depois de todas as entradas da pasta.
func nextOrder(list []registry.Entry, dir string) int {
	top := -1
	for _, e := range list {
		if e.Dir == dir && e.Order > top {
			top = e.Order
		}
	}
	return top + 1
}

// noun é o substantivo de um erro "não encontrado" e o gênero dele: o texto vai para a tela do dono.
type noun struct {
	name string
	fem  bool
}

var (
	nounTask    = noun{"tarefa", true}
	nounFolder  = noun{"pasta", true}
	nounProject = noun{"projeto", false}
	nounMachine = noun{"máquina", true}
)

// notFoundError é o ErrNotFound com o texto concordando com o gênero: tarefa "x" não encontrada, projeto "y"
// não encontrado. errors.Is(err, ErrNotFound) segue valendo (o status 404 da API depende disso).
type notFoundError struct {
	what noun
	id   string
}

func (e *notFoundError) Error() string {
	if e.what.fem {
		return fmt.Sprintf("%s %q não encontrada", e.what.name, e.id)
	}
	return fmt.Sprintf("%s %q não encontrado", e.what.name, e.id)
}

func (e *notFoundError) Is(target error) bool { return target == ErrNotFound }

func notFound(what noun, id string) error {
	return &notFoundError{what: what, id: id}
}
