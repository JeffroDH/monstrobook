package audible

import (
	_ "embed"
	"net/http"
	"strconv"

	"monstrobook/internal/httpx"
)

//go:embed ui-inject.js
var uiInjectSource string

// injectScript serves the account-page integration used by the bundled web client.
func (h *Handler) injectScript(w http.ResponseWriter, r *http.Request) error {
	body := []byte(uiInjectSource)
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return nil
	}
	if _, err := w.Write(body); err != nil {
		return httpx.Internal("Unable to write Audible UI script", err)
	}
	return nil
}
