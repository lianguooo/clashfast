package tunnel

import (
	"context"
	"errors"
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/rules/common"
	"net/netip"
	"testing"
)

func TestWaylineSmart(t *testing.T) {
	region, err := common.NewIPCIDR("192.0.2.0/24", "DIRECT")
	if err != nil {
		t.Fatal(err)
	}
	a, b, out := netip.MustParseAddr("192.0.2.2"), netip.MustParseAddr("192.0.2.3"), netip.MustParseAddr("198.51.100.1")
	rules := []C.Rule{common.NewDomain("blocked.test", "REJECT"), common.NewDomain("except.test", "DIRECT"), common.NewDomain("other.test", "other-exit")}
	for _, tc := range []struct {
		host string
		ips  []netip.Addr
		fail bool
		want string
	}{
		{"blocked.test", nil, false, "REJECT"}, {"except.test", nil, false, "DIRECT"},
		{"other.test", []netip.Addr{out}, false, ""}, {"cn.test", []netip.Addr{a, b}, false, "DIRECT"},
		{"split.test", []netip.Addr{a, out}, false, ""}, {"offline.test", []netip.Addr{a}, true, ""},
		{"empty.test", nil, false, ""},
	} {
		m := C.Metadata{Host: tc.host}
		target, _ := waylineDecision(&m, rules, region, func(context.Context, string) ([]netip.Addr, error) {
			if tc.fail {
				return tc.ips, errors.New("DNS")
			}
			return tc.ips, nil
		})
		if target != tc.want {
			t.Errorf("%s got %s", tc.host, target)
		}
		if tc.host == "cn.test" && (m.DstIP != a || m.RemoteAddress() != "192.0.2.2:0") {
			t.Error("DNS result not pinned")
		}
	}
	if _, _, err := browserRoute(&C.Metadata{}, nil, region); err == nil {
		t.Error("missing exit must fail")
	}
}

type browserProxy struct{ C.Proxy }

func (*browserProxy) Type() C.AdapterType { return C.Socks5 }
func (*browserProxy) Name() string        { return "DIRECT" }

func TestWaylineBrowserUsesExactProviderProxy(t *testing.T) {
	fixed := &browserProxy{}
	m := &C.Metadata{DstIP: netip.MustParseAddr("198.51.100.1")}
	region, err := common.NewIPCIDR("192.0.2.0/24", "DIRECT")
	if err != nil {
		t.Fatal(err)
	}
	for _, classifier := range []C.Rule{nil, region} {
		got, _, err := browserRoute(m, fixed, classifier)
		if err != nil || got != fixed {
			t.Fatal("bound proxy replaced by static name or system policy")
		}
	}
}
