// Comando pier: `pier serve` sobe a API e a tela; `pier token mint|list|revoke` cuida dos tokens.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"pier/internal/api"
	"pier/internal/auth"
	"pier/internal/dirs"
	"pier/internal/hosts"
	"pier/internal/images"
	"pier/internal/registry"
	"pier/internal/sessions"
	"pier/internal/sshcfg"
	"pier/internal/sshx"
	"pier/internal/store"
	"pier/internal/tmux"
	"pier/internal/web"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "pier:", err)
		os.Exit(1)
	}
}

const usage = `uso:
  pier [serve] [--listen 127.0.0.1:7681] [--data <dir>] [--key <arquivo>]
       [--gen-key] [--key-comment TEXTO] [--launch-token-env NOME] [--seed ARQUIVO]
       [--remote-state-dir DIR]
  pier token mint|list|revoke <label> [--data <dir>]`

func run(args []string) error {
	if len(args) == 0 || strings.HasPrefix(args[0], "-") {
		return serve(args)
	}
	switch args[0] {
	case "serve":
		return serve(args[1:])
	case "token":
		return tokenCmd(args[1:])
	default:
		return fmt.Errorf("comando desconhecido %q\n%s", args[0], usage)
	}
}

func home() (string, error) {
	h, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("pasta pessoal: %w", err)
	}
	return h, nil
}

// openStore cria a pasta de dados (se preciso) e abre o state.json dela.
func openStore(data string) (*store.Store, error) {
	if err := os.MkdirAll(data, 0o700); err != nil {
		return nil, err
	}
	return store.Open(filepath.Join(data, "state.json"))
}

func serve(args []string) error {
	h, err := home()
	if err != nil {
		return err
	}
	fset := flag.NewFlagSet("serve", flag.ContinueOnError)
	listen := fset.String("listen", "127.0.0.1:7681", "endereço HTTP")
	data := fset.String("data", filepath.Join(h, ".pier"), "pasta de dados")
	key := fset.String("key", filepath.Join(h, ".ssh", "id_ed25519"), "chave privada SSH")
	genKey := fset.Bool("gen-key", false, "gera a chave --key (ed25519) se ela não existir; o motor passa a anunciar a chave em /api/pubkey")
	keyComment := fset.String("key-comment", "pier", "comentário da chave pública")
	launchEnv := fset.String("launch-token-env", "", "nome da variável com o token desta execução (aceito além dos tokens do store)")
	seedFile := fset.String("seed", "", "JSON de seed do build (aliases, workspaces, launchers, hostKeys): aplicado só na primeira execução")
	remoteStateDir := fset.String("remote-state-dir", ".local/state/pier", "diretório do registro nas máquinas, relativo ao $HOME (para testes)")
	if err := fset.Parse(args); err != nil {
		return err
	}
	if err := registry.SetStateDir(*remoteStateDir); err != nil {
		return err
	}

	// O token de execução vem do ambiente e não é gravado em lugar nenhum: fica só em memória.
	var launchToken string
	if *launchEnv != "" {
		launchToken = os.Getenv(*launchEnv)
		if launchToken == "" {
			return fmt.Errorf("variável %s vazia", *launchEnv)
		}
	}

	st, err := openStore(*data)
	if err != nil {
		return err
	}
	if *seedFile != "" {
		if err := applySeed(st, *seedFile); err != nil {
			return err
		}
	}
	if *genKey {
		if _, err := os.Stat(*key); errors.Is(err, fs.ErrNotExist) {
			if err := sshx.GenerateKey(*key, *keyComment); err != nil {
				return fmt.Errorf("gerar chave SSH %s: %w", *key, err)
			}
		} else if err != nil {
			return err
		}
	}
	signer, err := sshx.LoadSigner(*key)
	if err != nil {
		return fmt.Errorf("chave SSH %s: %w", *key, err)
	}
	// Só com --gen-key o motor anuncia a chave: a do VPS não é anunciada.
	var publicKey string
	if *genKey {
		publicKey = sshx.PublicKeyLine(signer, *keyComment)
	}
	dialer := &sshx.Dialer{Signer: signer, HostKeys: st, Timeout: 10 * time.Second}
	resolve := func(alias string) (sshx.Target, error) {
		a, ok := store.FindAlias(st.Get(), alias)
		if !ok {
			return sshx.Target{}, fmt.Errorf("máquina desconhecida: %q", alias)
		}
		return sshx.Target{User: a.User, Host: a.Host, Port: a.Port}, nil
	}
	pool := hosts.NewPool(dialer, resolve)
	defer pool.Close()

	svc := &sessions.Service{
		Store: st, Runner: pool, Now: time.Now, NewID: store.NewID, CacheFor: time.Second,
		FoldersCache: filepath.Join(*data, "folders-cache.json"),
	}
	handler := api.New(api.Deps{
		Store:    st,
		Sessions: svc,
		Test:     dialer.Test,
		DirCheck: func(ctx context.Context, alias, dir string) error {
			_, err := pool.Run(ctx, alias, "test -d "+tmux.Shq(dir), nil)
			return err
		},
		ListDirs: func(ctx context.Context, alias, p string) (dirs.Listing, error) {
			return dirs.List(ctx, pool, alias, p)
		},
		SaveImage: func(ctx context.Context, alias string, data []byte) (string, error) {
			return images.Save(ctx, pool, alias, data, time.Now(), store.NewID())
		},
		ReadSSHConfig: func() ([]sshcfg.Entry, error) {
			return sshcfg.ReadFile(filepath.Join(h, ".ssh", "config"))
		},
		Attach:      pool.Attach,
		Forget:      pool.Forget,
		LaunchToken: launchToken,
		PublicKey:   publicKey,
		UI:          web.FS(),
		Limiter:     &auth.Limiter{},
	})

	srv := &http.Server{
		Addr:              *listen,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    64 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	fmt.Fprintf(os.Stderr, "pier escutando em http://%s (dados: %s)\n", *listen, *data)

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		return fmt.Errorf("desligamento: %w", err)
	}
	return nil
}

// applySeed aplica o seed do build, se o state ainda não decidiu sobre ele. Depois de
// decidido o arquivo nem é lido: pode até ter sido apagado do aparelho.
func applySeed(st *store.Store, path string) error {
	if st.Get().SeedApplied {
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("seed: %w", err)
	}
	if err := st.ApplySeed(data); err != nil {
		return fmt.Errorf("seed %s: %w", path, err)
	}
	return nil
}

// splitArgs separa flags de posicionais. Todas as flags do pier recebem um valor,
// então a flag e o valor seguinte vão juntos; isso deixa a label vir antes ou depois.
func splitArgs(args []string) (flags, pos []string) {
	for i := 0; i < len(args); i++ {
		a := args[i]
		if strings.HasPrefix(a, "-") && a != "-" {
			flags = append(flags, a)
			if !strings.Contains(a, "=") && i+1 < len(args) {
				i++
				flags = append(flags, args[i])
			}
			continue
		}
		pos = append(pos, a)
	}
	return flags, pos
}

func tokenCmd(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("falta a ação: mint, list ou revoke\n%s", usage)
	}
	action := args[0]
	h, err := home()
	if err != nil {
		return err
	}
	flags, pos := splitArgs(args[1:])
	fset := flag.NewFlagSet("token", flag.ContinueOnError)
	data := fset.String("data", filepath.Join(h, ".pier"), "pasta de dados")
	if err := fset.Parse(flags); err != nil {
		return err
	}
	// Mostra a pasta usada: um --data errado (ou o padrão diferente do serve) fica visível.
	fmt.Fprintf(os.Stderr, "dados: %s\n", *data)
	st, err := openStore(*data)
	if err != nil {
		return err
	}

	switch action {
	case "mint":
		if len(pos) != 1 {
			return errors.New("uso: pier token mint <label> [--data <dir>]")
		}
		return tokenMint(st, pos[0])
	case "list":
		return tokenList(st)
	case "revoke":
		if len(pos) != 1 {
			return errors.New("uso: pier token revoke <label> [--data <dir>]")
		}
		return tokenRevoke(st, pos[0])
	default:
		return fmt.Errorf("ação desconhecida %q: use mint, list ou revoke", action)
	}
}

// tokenMint imprime o token novo, e só ele, na saída padrão.
func tokenMint(st *store.Store, label string) error {
	label = strings.TrimSpace(label)
	if label == "" {
		return errors.New("label vazio")
	}
	token, hash, err := auth.Mint()
	if err != nil {
		return err
	}
	err = st.Update(func(s *store.State) error {
		for _, t := range s.Tokens {
			if t.Label == label && t.Revoked == nil {
				return fmt.Errorf("já existe token ativo com o label %q", label)
			}
		}
		s.Tokens = append(s.Tokens, store.Token{Label: label, Hash: hash, Created: time.Now()})
		return nil
	})
	if err != nil {
		return err
	}
	fmt.Println(token)
	return nil
}

func tokenList(st *store.Store) error {
	for _, t := range st.Get().Tokens {
		state := "ativo"
		if t.Revoked != nil {
			state = "revogado"
		}
		fmt.Printf("%s  %s  %s\n", t.Label, state, t.Created.Format(time.RFC3339))
	}
	return nil
}

// tokenRevoke revoga todos os tokens ativos com o label.
func tokenRevoke(st *store.Store, label string) error {
	return st.Update(func(s *store.State) error {
		now := time.Now()
		n := 0
		for i := range s.Tokens {
			if s.Tokens[i].Label == label && s.Tokens[i].Revoked == nil {
				s.Tokens[i].Revoked = &now
				n++
			}
		}
		if n == 0 {
			return fmt.Errorf("nenhum token ativo com o label %q", label)
		}
		return nil
	})
}
