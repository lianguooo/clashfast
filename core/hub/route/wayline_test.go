package route

import (
	"strings"
	"testing"

	"github.com/metacubex/http/httptest"
)

func TestWaylineLocalOnlyAndNoUpgrade(t *testing.T) {
	local := localRouter(&Config{})
	public := router(false, "", "", Cors{})
	for _, tc := range []struct{ method, path, body, want string }{
		{"POST", "/upgrade", "", ""}, {"POST", "/upgrade/", "", ""}, {"POST", "/upgrade/ui", "", ""},
		{"GET", "/wayline/entriesV2", "", ""},
		{"GET", "/wayline/nodesV3?page=0", "", `{"version":3,"ready":false,"revision":"","more":false,"nodes":[]}`},
		{"GET", "/wayline/nodesV3?page=2147483647", "", `{"version":3,"ready":false,"revision":"","more":false,"nodes":[]}`},
		{"POST", "/wayline/bindV3", `{"mode":"system","id":""}`, `{"version":3,"ready":false,"port":null}`},
	} {
		for _, localOnly := range []bool{true, false} {
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			w := httptest.NewRecorder()
			if localOnly {
				local.ServeHTTP(w, req)
			} else {
				public.ServeHTTP(w, req)
			}
			if localOnly && tc.want != "" {
				if w.Code != 200 || strings.TrimSpace(w.Body.String()) != tc.want || w.Header().Get("Cache-Control") != "no-store" {
					t.Errorf("%s: %d %s", tc.path, w.Code, w.Body)
				}
			} else if w.Code != 404 && w.Code != 405 {
				t.Errorf("%s unexpectedly reachable: %d", tc.path, w.Code)
			}
		}
	}
}

func TestWaylineRejectMalformedBrowserRequests(t *testing.T) {
	r := localRouter(&Config{})
	for _, query := range []string{"", "page=", "page=+1", "page=00", "page=2147483648", "page=-1", "page=0&page=1", "page=0&foo=x"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/wayline/nodesV3?"+query, nil))
		if w.Code != 400 {
			t.Errorf("GET %q: status %d", query, w.Code)
		}
	}
	for _, body := range []string{
		"{}", "null", `{"mode":"system"}`, `{"mode":"system","id":null}`,
		`{"mode":"system","id":""} {}`, `{"mode":"system","id":"","id":""}`,
		`{"mode":"global","mode":"system","id":""}`, `{"Mode":"system","id":""}`,
		`{"mode":"system","id":"","port":1080}`, `{"mode":"system","id":"a"}`,
		`{"mode":"fixed","id":""}`, `{"mode":"smart","id":""}`,
		`{"mode":"global","id":"` + strings.Repeat("A", 64) + `"}`,
		`{"mode":"global","id":"` + strings.Repeat("g", 64) + `"}`,
		`{"mode":"system","id":""}` + strings.Repeat(" ", 1024),
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("POST", "/wayline/bindV3", strings.NewReader(body)))
		if w.Code != 400 {
			t.Errorf("body %q: status %d", body, w.Code)
		}
	}
	for _, mode := range []string{"smart", "global"} {
		body := `{"id":"` + strings.Repeat("0a", 32) + `","mode":"` + mode + `"}`
		input, ok := parseBrowserBinding(strings.NewReader(body))
		if !ok || input.Mode != mode {
			t.Errorf("rejected valid %s", mode)
		}
	}
}

func TestWaylinePoolLocalOnly(t *testing.T) {
	local, public := localRouter(&Config{}), router(false, "", "", Cors{})
	for _, tc := range []struct {
		public        bool
		method, query string
		status        int
	}{
		{true, "GET", "", 404},
		{false, "GET", "", 503},
		{false, "GET", "?id=1", 400},
		{false, "POST", "", 405},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(tc.method, "/wayline/poolV1"+tc.query, nil)
		if tc.public {
			public.ServeHTTP(w, r)
		} else {
			local.ServeHTTP(w, r)
		}
		if w.Code != tc.status || (!tc.public && tc.method == "GET" && w.Header().Get("Cache-Control") != "no-store") {
			t.Fatalf("%+v got %d, %s", tc, w.Code, w.Body.String())
		}
	}
}

func TestWaylinePreconnectSelectionIPC(t *testing.T) {
	local, public := localRouter(&Config{}), router(false, "", "", Cors{})
	good := `{"group":"组","name":"出口"}`
	for _, tc := range []struct {
		public              bool
		method, query, body string
		status              int
	}{
		{true, "POST", "", good, 404},
		{false, "POST", "", good, 204},
		{false, "GET", "", "", 405},
		{false, "POST", "?name=test", good, 400},
		{false, "POST", "", `{"group":"a","name":""}`, 400},
		{false, "POST", "", `{"group":"a","name":"n","server":"host"}`, 400},
		{false, "POST", "", `{"group":"a","name":"n","name":"other"}`, 400},
		{false, "POST", "", `{"Group":"a","name":"n"}`, 400},
		{false, "POST", "", `{"group":"a","name":1}`, 400},
		{false, "POST", "", good + `{}`, 400},
		{false, "POST", "", good + strings.Repeat(" ", 4096), 400},
	} {
		r := httptest.NewRequest(tc.method, "/wayline/preconnectV1"+tc.query, strings.NewReader(tc.body))
		w := httptest.NewRecorder()
		if tc.public {
			public.ServeHTTP(w, r)
		} else {
			local.ServeHTTP(w, r)
		}
		if w.Code != tc.status || (!tc.public && tc.method == "POST" && w.Header().Get("Cache-Control") != "no-store") {
			t.Fatalf("%+v got %d", tc, w.Code)
		}
	}
}
