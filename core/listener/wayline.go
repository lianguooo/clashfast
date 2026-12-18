package listener

import (
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/listener/inbound"
	"net"
	"strconv"
	"strings"
)

// BoundWaylinePorts always checks the listeners that actually completed Listen,
// not merely the desired configuration (Listen can fail for individual ports).
func BoundWaylinePorts(wanted map[string]C.InboundListener) map[string]int {
	inboundMux.Lock()
	defer inboundMux.Unlock()
	ports := map[string]int{}
	for name, desired := range wanted {
		if !strings.HasPrefix(name, "wv:") {
			continue
		}
		actual := inboundListeners[name]
		if actual == nil || !actual.Config().Equal(desired.Config()) {
			return nil
		}
		cfg, ok := actual.Config().(*inbound.SocksOption)
		if !ok || cfg.Listen != "127.0.0.1" || cfg.UDP || cfg.Users == nil || len(cfg.Users) != 0 || cfg.SpecialRules != "" || cfg.Certificate != "" {
			return nil
		}
		if name == "wv:system" {
			if cfg.SpecialProxy != "" {
				return nil
			}
		} else if cfg.SpecialProxy == "" || (name != "wv:fixed:"+cfg.SpecialProxy && name != "wv:smart:"+cfg.SpecialProxy) {
			return nil
		}
		h, p, err := net.SplitHostPort(actual.Address())
		if err != nil || h != "127.0.0.1" || p != cfg.Port {
			return nil
		}
		n, err := strconv.Atoi(p)
		if err != nil || n < 1024 || n > 65535 || n == 18643 || n == 18644 {
			return nil
		}
		ports[name] = n
	}
	return ports
}
