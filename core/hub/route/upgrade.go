package route

import (
	"github.com/metacubex/chi"
	"github.com/metacubex/http"
)

// Data files may be refreshed, executables and dashboard code are packaged locally.
func upgradeRouter() http.Handler {
	r := chi.NewRouter()
	if !embedMode {
		r.Post("/geo", updateGeoDatabases)
	}
	return r
}
