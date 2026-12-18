package listener

import (
	"errors"
	"testing"

	C "github.com/metacubex/mihomo/constant"
)

type failedSocket struct{ C.InboundListener }

func (failedSocket) Listen(C.Tunnel) error { return errors.New("address already in use") }
func (failedSocket) Close() error          { panic("closing a listener that never started") }

type legacySocket struct{ C.InboundListener }

func (legacySocket) Listen(C.Tunnel) error { panic("legacy browser listener must never be opened") }

func TestWaylineFailedOrLegacyBindIsNotAdvertised(t *testing.T) {
	wanted := map[string]C.InboundListener{"failed": failedSocket{}, "wv:system": legacySocket{}, "wv:smart:test": legacySocket{}, "wv:fixed:test": legacySocket{}}
	PatchInboundListeners(wanted, nil, false)
	for name := range wanted {
		if inboundListeners[name] != nil {
			t.Fatal("unexpected listener", name)
		}
	}
}
