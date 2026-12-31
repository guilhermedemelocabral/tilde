package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"pier/internal/images"
)

// imageTimeout limita a gravação de uma imagem na máquina. Mais longo que mutateTimeout: no APK o motor
// está no celular, e 10 MB pela rede móvel até a máquina levam segundos.
const imageTimeout = 60 * time.Second

// uploadImage grava a imagem do corpo (os bytes, sem JSON) na máquina da pasta e devolve o caminho lá:
// {"path": "/root/.cache/tilde/imagens/<data-hora>-<id>.png"}. A tela digita o caminho no terminal.
func (s *server) uploadImage(w http.ResponseWriter, r *http.Request) {
	if s.d.SaveImage == nil {
		fail(w, notFound("este motor não grava imagens"))
		return
	}
	ws, err := s.d.Sessions.Folder(r.Context(), r.PathValue("id"))
	if err != nil {
		sessionFail(w, err)
		return
	}
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(imageTimeout))
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, images.Max))
	_ = rc.SetReadDeadline(time.Time{})
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeErr(w, http.StatusRequestEntityTooLarge, "too_large", fmt.Sprintf("imagem maior que %d MB", images.Max>>20))
			return
		}
		fail(w, badRequest("corpo da imagem incompleto: "+err.Error()))
		return
	}
	if _, ok := images.Sniff(data); !ok {
		writeErr(w, http.StatusUnsupportedMediaType, "invalid", images.ErrNotImage.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), imageTimeout)
	defer cancel()
	p, err := s.d.SaveImage(ctx, ws.Alias, data)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "internal", err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"path": p})
}
