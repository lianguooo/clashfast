package route

import (
	"bytes"
	"encoding/json"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"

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
func parseLocalPair(r io.Reader, first, second string, limit int) (map[string]string, bool) {
	input := make(map[string]string, 2)
	data, err := io.ReadAll(io.LimitReader(r, int64(limit)+1))
	if err != nil || len(data) > limit || !utf8.Valid(data) {
		return input, false
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return input, false
	}
	for dec.More() {
		key, err := dec.Token()
		field, ok := key.(string)
		if _, found := input[field]; err != nil || !ok || found || (field != first && field != second) {
			return input, false
		}
		val, err := dec.Token()
		str, ok := val.(string)
		if err != nil || !ok {
			return input, false
		}
		input[field] = str
	}
	if end, err := dec.Token(); err != nil || end != json.Delim('}') {
		return input, false
	}
	_, err = dec.Token()
	return input, err == io.EOF && len(input) == 2
}

func parseBrowserBinding(r io.Reader) (executor.BrowserBinding, bool) {
	fields, ok := parseLocalPair(r, "mode", "id", 1024)
	input := executor.BrowserBinding{Mode: fields["mode"], ID: fields["id"]}
	return input, ok && input.Valid()
}

func preconnectSelected(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	fields, ok := parseLocalPair(r.Body, "group", "name", 4096)
	if !ok || r.URL.RawQuery != "" || strings.TrimSpace(fields["group"]) == "" || strings.TrimSpace(fields["name"]) == "" {
		render.Status(r, http.StatusBadRequest)
		render.JSON(w, r, ErrBadRequest)
		return
	}
	executor.PreconnectSelected(fields["group"], fields["name"])
	render.NoContent(w, r)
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
