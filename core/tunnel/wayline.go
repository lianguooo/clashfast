package tunnel

import (
	"context"
	"errors"
	"net/netip"
	"strings"

	"github.com/metacubex/mihomo/component/resolver"
	C "github.com/metacubex/mihomo/constant"
)

// WaylineSmartRegion is replaced with each complete config. Old filters never
// decide a destination in the next subscription.
var waylineRegion C.Rule

func SetWaylineRegion(region C.Rule) {
	configMux.Lock()
	waylineRegion = region
	configMux.Unlock()
}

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
			return m.SpecialProxy, nil
		}
	}
	if allInRegion(ips, region) {
		// Pin the approved answer for direct dialing to avoid a second DNS lookup.
		m.DstIP = ips[0].Unmap()
		return "DIRECT", region
	}
	return m.SpecialProxy, nil
}

func waylineRoute(m *C.Metadata) (C.Proxy, C.Rule, error) {
	configMux.RLock()
	fixed := proxies[m.SpecialProxy]
	policy, region, exits := rules, waylineRegion, proxies
	configMux.RUnlock()
	if fixed == nil || fixed.Type() < C.Shadowsocks || fixed.Name() != m.SpecialProxy {
		return nil, nil, errors.New("Wayline browser exit unavailable")
	}
	if m.InName == "wv:fixed:"+m.SpecialProxy {
		return fixed, nil, nil
	}
	if m.InName != "wv:smart:"+m.SpecialProxy || region == nil {
		return nil, nil, errors.New("Wayline smart binding unavailable")
	}
	target, rule := waylineDecision(m, policy, region, resolver.LookupIP)
	if exits[target] == nil {
		return nil, nil, errors.New("Wayline smart decision unavailable")
	}
	return exits[target], rule, nil
}

func isWaylineRoute(name string) bool {
	return strings.HasPrefix(name, "wv:fixed:") || strings.HasPrefix(name, "wv:smart:")
}
