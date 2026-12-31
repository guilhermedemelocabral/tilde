package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"

	"pier/internal/sshcfg"
	"pier/internal/sshx"
	"pier/internal/store"
)

func TestListSSHConfigAuthAndNilReader(t *testing.T) {
	e := newEnv(t)
	wantError(t, e.raw("GET", "/api/ssh-config", nil), http.StatusUnauthorized, "unauthorized")

	rec := e.call("GET", "/api/ssh-config", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if strings.TrimSpace(rec.Body.String()) != `{"hosts":[]}` {
		t.Fatalf("body = %q, quer {\"hosts\":[]}", rec.Body.String())
	}
}

func TestListSSHConfigNotExistAndError(t *testing.T) {
	e1 := newEnvWith(t, func(d *Deps) {
		d.ReadSSHConfig = func() ([]sshcfg.Entry, error) { return nil, os.ErrNotExist }
	})
	rec := e1.call("GET", "/api/ssh-config", "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"hosts":[]}` {
		t.Fatalf("ErrNotExist: status=%d body=%s", rec.Code, rec.Body.String())
	}

	e2 := newEnvWith(t, func(d *Deps) {
		d.ReadSSHConfig = func() ([]sshcfg.Entry, error) { return nil, errors.New(`open C:\Users\segredo\.ssh\config: permission denied`) }
	})
	rec2 := e2.call("GET", "/api/ssh-config", "")
	if rec2.Code != http.StatusInternalServerError {
		t.Fatalf("erro inesperado: status=%d body=%s", rec2.Code, rec2.Body.String())
	}
	if strings.Contains(rec2.Body.String(), "segredo") || !strings.Contains(rec2.Body.String(), "não foi possível ler ~/.ssh/config") {
		t.Fatalf("erro vazou ou mensagem errada: body=%s", rec2.Body.String())
	}

	e3 := newEnvWith(t, func(d *Deps) {
		d.ReadSSHConfig = func() ([]sshcfg.Entry, error) { return nil, errors.New("arquivo ssh config excede 1048576 bytes") }
	})
	rec3 := e3.call("GET", "/api/ssh-config", "")
	if rec3.Code != http.StatusInternalServerError || !strings.Contains(rec3.Body.String(), "arquivo ~/.ssh/config excede 1 MiB") {
		t.Fatalf("erro tamanho: status=%d body=%s", rec3.Code, rec3.Body.String())
	}
}

func TestListSSHConfigMarksExistingAliases(t *testing.T) {
	e := newEnvWith(t, func(d *Deps) {
		d.ReadSSHConfig = func() ([]sshcfg.Entry, error) {
			return []sshcfg.Entry{
				{Name: "vps", User: "root", Host: "10.0.0.1", Port: 22},
				{Name: "lab", User: "dev", Host: "10.0.0.2", Port: 2222},
			}, nil
		}
	})
	if err := e.st.Update(func(s *store.State) error {
		store.AppendAlias(s, store.Alias{Name: "vps", User: "root", Host: "10.0.0.1", Port: 22})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	rec := e.call("GET", "/api/ssh-config", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var got struct {
		Hosts []sshConfigView `json:"hosts"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Hosts) != 2 {
		t.Fatalf("hosts = %+v", got.Hosts)
	}
	if !got.Hosts[0].Exists || got.Hosts[0].Name != "vps" {
		t.Fatalf("hosts[0] = %+v, quer exists=true", got.Hosts[0])
	}
	if got.Hosts[1].Exists || got.Hosts[1].Name != "lab" || got.Hosts[1].Port != 2222 {
		t.Fatalf("hosts[1] = %+v, quer exists=false", got.Hosts[1])
	}
}

func TestAliasFlexibleURI(t *testing.T) {
	e := newEnv(t)
	e.testRes = sshx.TestResult{Result: "ok"}

	rec := e.call("POST", "/api/aliases/test", `{"uri":"u@10.0.0.1"}`)
	if rec.Code != http.StatusOK || e.testTgt.User != "u" || e.testTgt.Host != "10.0.0.1" || e.testTgt.Port != 22 {
		t.Fatalf("test u@10.0.0.1: status=%d tgt=%+v body=%s", rec.Code, e.testTgt, rec.Body.String())
	}

	rec = e.call("POST", "/api/aliases/test", `{"uri":"  u@10.0.0.1:2222  "}`)
	if rec.Code != http.StatusOK || e.testTgt.Port != 2222 {
		t.Fatalf("test u@10.0.0.1:2222: status=%d tgt=%+v body=%s", rec.Code, e.testTgt, rec.Body.String())
	}

	rec = e.call("POST", "/api/aliases", `{"name":"box1","uri":"u@[fd7a::1]:22"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create IPv6: status=%d body=%s", rec.Code, rec.Body.String())
	}
	a, ok := store.FindAlias(e.st.Get(), "box1")
	if !ok || a.User != "u" || a.Host != "fd7a::1" || a.Port != 22 {
		t.Fatalf("alias salvo = %+v (ok=%v)", a, ok)
	}

	rec = e.call("POST", "/api/aliases/test", `{"uri":"vps"}`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "use usuario@host") {
		t.Fatalf("test vps: status=%d body=%s", rec.Code, rec.Body.String())
	}

	for _, bad := range []string{
		"alice@host-interno:22@atacante.example",
		"u@10.0.0.1/path",
		"u@10.0.0.1?x=1",
		"u@10.0.0.1#frag",
	} {
		rec = e.call("POST", "/api/aliases/test", `{"uri":"`+bad+`"}`)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("test %q: status=%d body=%s, quer 400", bad, rec.Code, rec.Body.String())
		}
	}
}
