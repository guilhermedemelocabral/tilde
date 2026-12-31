package images

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

var (
	pngHead  = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	jpegHead = []byte("\xff\xd8\xff\xe0\x00\x10JFIF")
	gifHead  = []byte("GIF89a\x01\x00\x01\x00")
	webpHead = []byte("RIFF\x24\x00\x00\x00WEBPVP8 ")
)

func TestSniff(t *testing.T) {
	cases := []struct {
		name string
		data []byte
		ext  string
		ok   bool
	}{
		{"png", pngHead, "png", true},
		{"jpeg", jpegHead, "jpg", true},
		{"gif87", []byte("GIF87a\x01\x00"), "gif", true},
		{"gif89", gifHead, "gif", true},
		{"webp", webpHead, "webp", true},
		{"vazio", nil, "", false},
		{"texto", []byte("echo oi > /tmp/x"), "", false},
		{"riff sem webp", []byte("RIFF\x24\x00\x00\x00WAVEfmt "), "", false},
		{"png cortado", []byte("\x89PNG\r\n"), "", false},
	}
	for _, c := range cases {
		ext, ok := Sniff(c.data)
		if ext != c.ext || ok != c.ok {
			t.Errorf("%s: Sniff = (%q, %v), quer (%q, %v)", c.name, ext, ok, c.ext, c.ok)
		}
	}
}

func TestName(t *testing.T) {
	at := time.Date(2026, 11, 9, 14, 3, 22, 0, time.UTC)
	if got := Name(at, "3fa9c1d2", "png"); got != "20261109-140322-3fa9c1d2.png" {
		t.Fatalf("Name = %q", got)
	}
}

func TestCommandGravaNaPastaDoCacheSoParaODono(t *testing.T) {
	cmd := Command("20261109-140322-3fa9c1d2.png")
	for _, want := range []string{
		"umask 077",
		"set -C",
		`"$HOME/.cache/tilde/imagens"`,
		"mkdir -p",
		`chmod 700 "$d"`,
		"cat >",
		"'20261109-140322-3fa9c1d2.png'",
		"printf",
	} {
		if !strings.Contains(cmd, want) {
			t.Errorf("Command sem %q: %s", want, cmd)
		}
	}
}

type fakeRunner struct {
	alias, cmd string
	stdin      []byte
	out        []byte
	err        error
}

func (f *fakeRunner) Run(ctx context.Context, alias, cmd string, stdin []byte) ([]byte, error) {
	f.alias, f.cmd, f.stdin = alias, cmd, stdin
	return f.out, f.err
}

func TestSaveMandaOsBytesEDevolveOCaminho(t *testing.T) {
	data := append(append([]byte{}, pngHead...), 1, 2, 3)
	r := &fakeRunner{out: []byte("/root/.cache/tilde/imagens/20261109-140322-3fa9c1d2.png\n")}
	at := time.Date(2026, 11, 9, 14, 3, 22, 0, time.UTC)
	p, err := Save(context.Background(), r, "vps", data, at, "3fa9c1d2")
	if err != nil {
		t.Fatal(err)
	}
	if p != "/root/.cache/tilde/imagens/20261109-140322-3fa9c1d2.png" {
		t.Fatalf("caminho = %q", p)
	}
	if r.alias != "vps" || string(r.stdin) != string(data) {
		t.Fatalf("alias %q, stdin %d bytes", r.alias, len(r.stdin))
	}
	if r.cmd != Command("20261109-140322-3fa9c1d2.png") {
		t.Fatalf("cmd = %q", r.cmd)
	}
}

func TestSaveRecusaOQueNaoEImagem(t *testing.T) {
	r := &fakeRunner{}
	_, err := Save(context.Background(), r, "vps", []byte("#!/bin/sh\nrm -rf ~"), time.Now(), "ab")
	if !errors.Is(err, ErrNotImage) {
		t.Fatalf("err = %v, quer ErrNotImage", err)
	}
	if r.cmd != "" {
		t.Fatal("não podia rodar nada na máquina")
	}
}

func TestSaveFalhaSemCaminho(t *testing.T) {
	r := &fakeRunner{out: []byte("  \n")}
	if _, err := Save(context.Background(), r, "vps", pngHead, time.Now(), "ab"); err == nil {
		t.Fatal("saída vazia tinha que ser erro")
	}
	r = &fakeRunner{err: errors.New("disco cheio")}
	if _, err := Save(context.Background(), r, "vps", pngHead, time.Now(), "ab"); err == nil || !strings.Contains(err.Error(), "disco cheio") {
		t.Fatalf("err = %v", err)
	}
}
