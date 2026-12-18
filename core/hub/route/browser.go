package route

import (
	"bytes"
	"encoding/json"
	"io"
	"strconv"
	"strings"

	"github.com/metacubex/chi/render"
	"github.com/metacubex/http"
	"github.com/metacubex/mihomo/hub/executor"
)

func browserNodes(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	value, ok := strings.CutPrefix(r.URL.RawQuery, "page=")
	page, err := strconv.ParseUint(value, 10, 31)
	if !ok || err != nil || strconv.FormatUint(page, 10) != value {
		render.Status(r, http.StatusBadRequest)
		render.JSON(w, r, ErrBadRequest)
		return
	}
	render.JSON(w, r, executor.BrowserNodes(uint32(page)))
}

// Use tokens to reject duplicate fields, case aliases, non-string values,
// trailing JSON and unknown keys rather than silently choosing a binding.
func parseBrowserBinding(r io.Reader) (executor.BrowserBinding, bool) {
	var input executor.BrowserBinding
	data, err := io.ReadAll(io.LimitReader(r, 1025))
	if err != nil || len(data) > 1024 {
		return input, false
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return input, false
	}
	seen := map[string]bool{}
	for dec.More() {
		key, err := dec.Token()
		field, ok := key.(string)
		if err != nil || !ok || seen[field] {
			return input, false
		}
		seen[field] = true
		val, err := dec.Token()
		str, ok := val.(string)
		if err != nil || !ok {
			return input, false
		}
		switch field {
		case "mode":
			input.Mode = str
		case "id":
			input.ID = str
		default:
			return input, false
		}
	}
	if end, err := dec.Token(); err != nil || end != json.Delim('}') {
		return input, false
	}
	_, err = dec.Token()
	return input, err == io.EOF && seen["mode"] && seen["id"] && input.Valid()
}

func browserBind(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	input, ok := parseBrowserBinding(r.Body)
	if !ok || r.URL.RawQuery != "" {
		render.Status(r, http.StatusBadRequest)
		render.JSON(w, r, ErrBadRequest)
		return
	}
	render.JSON(w, r, executor.BindBrowser(input))
}

func poolStats(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.RawQuery != "" || r.ContentLength != 0 {
		render.Status(r, http.StatusBadRequest)
		render.JSON(w, r, ErrBadRequest)
		return
	}
	stats, ok := executor.PoolStats()
	if !ok {
		render.Status(r, http.StatusServiceUnavailable)
		render.JSON(w, r, render.M{"message": "pool unavailable"})
		return
	}
	render.JSON(w, r, stats)
}
