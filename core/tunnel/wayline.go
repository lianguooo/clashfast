package tunnel

import (
	"context"
	"errors"
	"net"
	"net/netip"

	"github.com/metacubex/mihomo/component/resolver"
	C "github.com/metacubex/mihomo/constant"
	icontext "github.com/metacubex/mihomo/context"
)

func allInRegion(ips []netip.Addr, region C.Rule) bool {
	if len(ips) == 0 || region == nil {
		return false
	}
	for _, ip := range ips {
		if !ip.IsValid() {
			return false
		}
		// An independent metadata value avoids reusing a cached GeoIP from another IP.
		if hit, _ := region.Match(&C.Metadata{DstIP: ip.Unmap()}, C.RuleMatchHelper{}); !hit {
			return false
		}
	}
	return true
}

func waylineDecision(m *C.Metadata, policy []C.Rule, region C.Rule, lookup func(context.Context, string) ([]netip.Addr, error)) (string, C.Rule) {
	// Evaluate explicit domain exceptions first. Never apply MATCH, process rules,
	// proxy group selections, or a default DIRECT policy to a fixed binding.
	for _, r := range policy {
		switch r.RuleType() {
		case C.Domain, C.DomainSuffix, C.DomainKeyword, C.DomainRegex, C.DomainWildcard, C.GEOSITE, C.IPCIDR, C.IPSuffix:
		default:
			continue
		}
		switch r.Adapter() {
		case "DIRECT", "REJECT", "REJECT-DROP":
			if m.Host != "" && (r.RuleType() == C.IPCIDR || r.RuleType() == C.IPSuffix) {
				continue
			}
			if hit, target := r.Match(m, C.RuleMatchHelper{}); hit && target == r.Adapter() {
				return target, r
			}
		}
	}
	ips := []netip.Addr{m.DstIP}
	if m.Host != "" {
		ctx, cancel := context.WithTimeout(context.Background(), resolver.DefaultDNSTimeout)
		defer cancel()
		var err error
		ips, err = lookup(ctx, m.Host)
		if err != nil {
			return "", nil
		}
	}
	if allInRegion(ips, region) {
		// Pin the approved answer for direct dialing to avoid a second DNS lookup.
		m.DstIP = ips[0].Unmap()
		m.Host = "" // Metadata.RemoteAddress prefers Host over DstIP.
		return "DIRECT", region
	}
	return "", nil
}

// HandleBrowserTCP follows the same sniff, dial, statistics and relay path as
// other TCP requests. An immutable binding resolves to an adapter, never a
// name in the static map. A nil classifier means fixed global routing.
func HandleBrowserTCP(conn net.Conn, m *C.Metadata, lookup func() (C.Proxy, C.Rule)) {
	handleTCPWithRoute(icontext.NewConnContext(conn, m), func(metadata *C.Metadata) (C.Proxy, C.Rule, error) {
		fixed, region := lookup()
		return browserRoute(metadata, fixed, region)
	})
}

func browserRoute(m *C.Metadata, fixed C.Proxy, region C.Rule) (C.Proxy, C.Rule, error) {
	if fixed == nil || fixed.Type() < C.Shadowsocks {
		return nil, nil, errors.New("clashfast browser exit unavailable")
	}
	if region == nil {
		m.SpecialProxy = fixed.Name() // report the actual route even in system Direct mode
		return fixed, nil, nil
	}
	configMux.RLock()
	policy, exits := rules, proxies
	configMux.RUnlock()
	target, rule := waylineDecision(m, policy, region, resolver.LookupIP)
	if target == "" {
		m.SpecialProxy = fixed.Name()
		return fixed, nil, nil
	}
	if exits[target] == nil {
		return nil, nil, errors.New("clashfast smart decision unavailable")
	}
	return exits[target], rule, nil
}
