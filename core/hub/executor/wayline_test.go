package executor

import (
	"github.com/metacubex/mihomo/adapter"
	C "github.com/metacubex/mihomo/constant"
	"testing"
)

func TestWaylineCatalog(t *testing.T) {
	proxy, err := adapter.ParseProxy(map[string]any{"type": "socks5", "name": "east", "server": "127.0.0.1", "port": 9000})
	if err != nil {
		t.Fatal(err)
	}
	defer proxy.Close()
	ports := map[string]int{"wv:system": 19640, "wv:fixed:east": 19641, "wv:smart:east": 29641}
	exits := map[string]C.Proxy{"east": proxy}
	c := compileCatalog(ports, exits, true)
	if !c.Ready || len(c.Entries) != 1 || *c.Entries[0].Smart != 29641 || c.Entries[0].Name != "east" {
		t.Fatal(c)
	}
	if compileCatalog(ports, nil, true).Ready || compileCatalog(ports, exits, false).Ready {
		t.Fatal("missing target or geo")
	}
	ports["wv:fixed:east"] = 19640
	if compileCatalog(ports, exits, true).Ready {
		t.Fatal("port conflict")
	}
	delete(ports, "wv:fixed:east")
	if compileCatalog(ports, exits, true).Ready {
		t.Fatal("orphan smart")
	}
}
