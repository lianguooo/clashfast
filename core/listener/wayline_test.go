package listener

import (
	"errors"
	C "github.com/metacubex/mihomo/constant"
	"testing"
)

type checkedSocket struct {
	C.InboundListener
	addr string
}

func (c checkedSocket) Address() string { return c.addr }

func TestWaylinePortsRequireActiveSocket(t *testing.T) {
	const name = "wv:fixed:Paris"
	cfg, err := ParseListener(map[string]any{"name": name, "type": "socks", "users": []any{}, "udp": false, "proxy": "Paris", "listen": "127.0.0.1", "port": 19641})
	if err != nil {
		t.Fatal(err)
	}
	expected := map[string]C.InboundListener{name: cfg}
	if BoundWaylinePorts(expected) != nil {
		t.Fatal("unbound socket advertised")
	}
	defer delete(inboundListeners, name)
	inboundListeners[name] = checkedSocket{cfg, "127.0.0.1:19641"}
	if BoundWaylinePorts(expected)[name] != 19641 {
		t.Fatalf("failed to publish %v", cfg.Config())
	}
	inboundListeners[name] = checkedSocket{cfg, "0.0.0.0:19641"}
	if BoundWaylinePorts(expected) != nil {
		t.Fatal("wildcard bind")
	}
	inboundListeners[name] = checkedSocket{cfg, "127.0.0.1:19642"}
	if BoundWaylinePorts(expected) != nil {
		t.Fatal("unexpected port")
	}
}

// Some upstream adapters dereference an uninitialized transport in Close.
type failedSocket struct{ C.InboundListener }

func (failedSocket) Listen(C.Tunnel) error { return errors.New("address already in use") }
func (failedSocket) Close() error          { panic("closing a listener that never started") }
func TestWaylineFailedBindIsNotAdvertised(t *testing.T) {
	wanted := map[string]C.InboundListener{"wv:system": failedSocket{}}
	PatchInboundListeners(wanted, nil, false)
	if BoundWaylinePorts(wanted) != nil {
		t.Fatal("failed socket was published")
	}
}
