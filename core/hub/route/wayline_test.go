package route

import (
	"github.com/metacubex/http/httptest"
	"testing"
)

func TestWaylineLocalOnlyAndNoUpgrade(t *testing.T) {
	for _, local := range []bool{true, false} {
		for _, req := range []struct{ method, path string }{{"POST", "/upgrade"}, {"POST", "/upgrade/"}, {"POST", "/upgrade/ui"}, {"GET", "/wayline/entriesV2"}} {
			r := httptest.NewRequest(req.method, req.path, nil)
			w := httptest.NewRecorder()
			if local {
				localRouter(&Config{}).ServeHTTP(w, r)
			} else {
				router(false, "", "", Cors{}).ServeHTTP(w, r)
			}
			if local && req.method == "GET" {
				if w.Code != 200 || w.Body.String() != "{\"version\":2,\"ready\":false,\"systemPort\":null,\"entries\":[]}\n" {
					t.Error(w.Code, w.Body.String())
				}
			} else if w.Code != 404 && w.Code != 405 {
				t.Error(req.path, w.Code)
			}
		}
	}
}
