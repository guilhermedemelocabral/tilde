package api

import (
	"strings"
	"testing"

	"pier/internal/store"
)

func seedRyzen(e *env, dir string) {
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}}
	})
	seedFolder(e, "w1", "ryzen", dir, "app")
}

// I2: a pasta é normalizada no PUT; /home/u/outro/ vira /home/u/outro.
func TestPutWorkspaceNormalizesDir(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/home/u/app")
	wantStatus(t, e.call("PUT", "/api/workspaces/w1", `{"dir":"/home/u/outro/"}`), 200)
	if ws := e.folder("w1"); ws.Dir != "/home/u/outro" {
		t.Fatalf("Dir = %q, quer /home/u/outro", ws.Dir)
	}
}

// I2: mudar a pasta com sessões abertas na antiga é 409; sem mudar a pasta, não.
func TestPutDirWithOpenSessionsIs409(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/home/u/app")
	e.sess.open = true
	msg := wantError(t, e.call("PUT", "/api/workspaces/w1", `{"dir":"/home/u/outro"}`), 409, "conflict")
	if msg != "há tarefas abertas nesta pasta; encerre ou arquive antes de mudar" {
		t.Fatalf("mensagem = %q", msg)
	}
	if ws := e.folder("w1"); ws.Dir != "/home/u/app" {
		t.Fatalf("pasta mudou apesar do 409: %q", ws.Dir)
	}
	wantStatus(t, e.call("PUT", "/api/workspaces/w1", `{"label":"novo","dir":"/home/u/app/"}`), 200)
}

// Trocar a pasta para um caminho que já é de outra pasta da máquina é 409.
func TestPutDirDuplicateIs409(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/home/u/app")
	seedFolder(e, "w2", "ryzen", "/home/u/outro", "outro")
	msg := wantError(t, e.call("PUT", "/api/workspaces/w1", `{"dir":"/home/u/outro"}`), 409, "conflict")
	if msg != "essa pasta já está no menu" {
		t.Fatalf("mensagem = %q", msg)
	}
}

// Pasta na máquina não impede apagar o alias: ela fica na máquina. Só a legada no state.json impede.
func TestDeleteAliasWithMachineFoldersIs204(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/home/u/app")
	wantStatus(t, e.call("DELETE", "/api/aliases/ryzen", ""), 204)
	if len(e.sess.folders) != 1 {
		t.Fatalf("pastas da máquina = %d, quer 1 (ficam na máquina)", len(e.sess.folders))
	}
}

// I3: apagar alias solta a conexão de controle dele.
func TestDeleteAliasForgetsConnection(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u", Host: "h", Port: 22}} })
	wantStatus(t, e.call("DELETE", "/api/aliases/ryzen", ""), 204)
	if len(e.forgot) != 1 || e.forgot[0] != "ryzen" {
		t.Fatalf("Forget = %v, quer [ryzen]", e.forgot)
	}
}

// I3: apagar host key solta as conexões dos aliases daquele host:porta, e só delas.
func TestDeleteHostKeyForgetsAliasesOnThatHost(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) {
		s.Aliases = []store.Alias{
			{Name: "ryzen", User: "u", Host: "100.64.0.2", Port: 22},
			{Name: "outro", User: "u", Host: "10.0.0.1", Port: 22},
		}
	})
	wantStatus(t, e.call("DELETE", "/api/hostkeys/100.64.0.2:22", ""), 204)
	if len(e.forgot) != 1 || e.forgot[0] != "ryzen" {
		t.Fatalf("Forget = %v, quer [ryzen]", e.forgot)
	}
}

// I3: import com alias de mesmo nome e outro destino é 409, e nada entra.
func TestImportAliasConflictIs409(t *testing.T) {
	e := newEnv(t)
	e.seed(func(s *store.State) { s.Aliases = []store.Alias{{Name: "ryzen", User: "u1", Host: "h", Port: 22}} })
	body := `{"aliases":[{"name":"ryzen","user":"u2","host":"h","port":22},{"name":"extra","user":"u","host":"h","port":22}]}`
	msg := wantError(t, e.call("POST", "/api/import", body), 409, "conflict")
	if !strings.Contains(msg, "ryzen") {
		t.Fatalf("mensagem não lista o conflito: %q", msg)
	}
	st := e.st.Get()
	if len(st.Aliases) != 1 || st.Aliases[0].User != "u1" {
		t.Fatalf("aliases mudaram: %v", st.Aliases)
	}
}

// I3: lançador do import sem nome é 400 e o estado não muda.
func TestImportEmptyLauncherNameIs400(t *testing.T) {
	e := newEnv(t)
	before := len(e.st.Get().Launchers)
	wantError(t, e.call("POST", "/api/import", `{"launchers":[{"name":"  ","cmd":"x","resume":""}]}`), 400, "invalid")
	if n := len(e.st.Get().Launchers); n != before {
		t.Fatalf("lançadores = %d, quer %d", n, before)
	}
}

// I2: import com /root/app/ não duplica o workspace /root/app.
func TestImportNormalizesWorkspaceDir(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/root/app")
	wantStatus(t, e.call("POST", "/api/import", `{"workspaces":[{"alias":"ryzen","dir":"/root/app/"}]}`), 204)
	if n := len(e.st.Get().Workspaces); n != 1 {
		t.Fatalf("workspaces = %d, quer 1", n)
	}
}

// I4: as rotas mutantes de sessão e de workspace recebem prazo de 15 s.
func TestMutatingRoutesHaveDeadline(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/home/u/app")
	wantStatus(t, e.call("POST", "/api/workspaces/w1/sessions", `{"launcher":"shell","cols":80,"rows":24}`), 201)
	if !e.sess.createDeadline {
		t.Fatal("criar sessão sem prazo")
	}
	wantStatus(t, e.call("POST", "/api/workspaces/w1/sessions/00000001/archive", ""), 204)
	if !e.sess.archiveDeadline {
		t.Fatal("arquivar sessão sem prazo")
	}
	wantStatus(t, e.call("PUT", "/api/workspaces/w1", `{"dir":"/home/u/outro"}`), 200)
	if !e.dirDeadline {
		t.Fatal("PUT de workspace sem prazo na checagem de pasta")
	}
}

// O dir precisa ser absoluto, como no POST: relativo e vazio são 400, e a pasta não muda.
func TestPutDirMustBeAbsolute(t *testing.T) {
	e := newEnv(t)
	seedRyzen(e, "/home/u/app")
	for _, body := range []string{`{"dir":"rel"}`, `{"dir":""}`} {
		wantError(t, e.call("PUT", "/api/workspaces/w1", body), 400, "invalid")
	}
	if ws := e.folder("w1"); ws.Dir != "/home/u/app" {
		t.Fatalf("pasta mudou apesar do 400: %q", ws.Dir)
	}
	if e.dirCalls != 0 {
		t.Fatalf("DirCheck chamado %d vezes com dir inválido", e.dirCalls)
	}
}
