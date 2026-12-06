package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"pier/internal/images"
)

// savedImage registra a chamada a SaveImage.
type savedImage struct {
	calls    int
	alias    string
	data     []byte
	deadline bool
	path     string
	err      error
}

func imageEnv(t *testing.T) (*env, *savedImage) {
	t.Helper()
	sv := &savedImage{path: "/root/.cache/tilde/imagens/20261109-140322-3fa9c1d2.png"}
	e := newEnvWith(t, func(d *Deps) {
		d.SaveImage = func(ctx context.Context, alias string, data []byte) (string, error) {
			sv.calls++
			sv.alias, sv.data = alias, data
			_, sv.deadline = ctx.Deadline()
			return sv.path, sv.err
		}
	})
	seedFolder(e, "w1", "vps", "/root/app", "app")
	return e, sv
}

func (e *env) postImage(target string, body []byte) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequest(http.MethodPost, target, bytes.NewReader(body))
	req.RemoteAddr = remote
	req.Header.Set("Authorization", "Bearer "+e.tok)
	req.Header.Set("Content-Type", "image/png")
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

var tinyPNG = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01")

func TestUploadImageGravaNaMaquinaDaPasta(t *testing.T) {
	e, sv := imageEnv(t)
	rec := e.postImage("/api/workspaces/w1/images", tinyPNG)
	wantStatus(t, rec, http.StatusCreated)
	var got struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Path != sv.path {
		t.Fatalf("path = %q", got.Path)
	}
	if sv.alias != "vps" || !bytes.Equal(sv.data, tinyPNG) || !sv.deadline {
		t.Fatalf("SaveImage(alias %q, %d bytes, prazo %v)", sv.alias, len(sv.data), sv.deadline)
	}
}

func TestUploadImageExigeToken(t *testing.T) {
	e, sv := imageEnv(t)
	req := httptest.NewRequest(http.MethodPost, "/api/workspaces/w1/images", bytes.NewReader(tinyPNG))
	req.RemoteAddr = remote
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	wantStatus(t, rec, http.StatusUnauthorized)
	if sv.calls != 0 {
		t.Fatal("gravou sem token")
	}
}

func TestUploadImagePastaDesconhecida(t *testing.T) {
	e, sv := imageEnv(t)
	wantStatus(t, e.postImage("/api/workspaces/nao-existe/images", tinyPNG), http.StatusNotFound)
	if sv.calls != 0 {
		t.Fatal("gravou numa pasta que não existe")
	}
}

func TestUploadImageRecusaQuemNaoEImagem(t *testing.T) {
	e, sv := imageEnv(t)
	rec := e.postImage("/api/workspaces/w1/images", []byte("#!/bin/sh\necho oi\n"))
	wantStatus(t, rec, http.StatusUnsupportedMediaType)
	if sv.calls != 0 {
		t.Fatal("mandou à máquina o que não é imagem")
	}
	wantStatus(t, e.postImage("/api/workspaces/w1/images", nil), http.StatusUnsupportedMediaType)
}

func TestUploadImageAcimaDoTeto(t *testing.T) {
	e, sv := imageEnv(t)
	big := make([]byte, images.Max+1)
	copy(big, tinyPNG)
	rec := e.postImage("/api/workspaces/w1/images", big)
	wantStatus(t, rec, http.StatusRequestEntityTooLarge)
	if sv.calls != 0 {
		t.Fatal("gravou acima do teto")
	}
	// No teto exato passa.
	ok := make([]byte, images.Max)
	copy(ok, tinyPNG)
	wantStatus(t, e.postImage("/api/workspaces/w1/images", ok), http.StatusCreated)
}

func TestUploadImageFalhaNaMaquina(t *testing.T) {
	e, sv := imageEnv(t)
	sv.err = errors.New("gravar a imagem em vps: disco cheio")
	rec := e.postImage("/api/workspaces/w1/images", tinyPNG)
	wantStatus(t, rec, http.StatusBadGateway)
	if !bytes.Contains(rec.Body.Bytes(), []byte("disco cheio")) {
		t.Fatalf("corpo: %s", rec.Body.String())
	}
}
