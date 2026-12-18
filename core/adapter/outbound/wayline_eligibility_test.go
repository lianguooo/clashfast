package outbound

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"sync"
	"testing"
	"time"

	"github.com/metacubex/mihomo/component/dialer"
	"github.com/metacubex/mihomo/component/resolver"
	tlsC "github.com/metacubex/mihomo/component/tls"
	C "github.com/metacubex/mihomo/constant"
)

func warmVless(o *VlessOption) ProxyAdapter {
	base := &Base{name: "fixture", addr: net.JoinHostPort(o.Server, "443"), dialer: dialer.NewDialer()}
	return WithPreconnect(&Vless{Base: base, option: o, realityConfig: &tlsC.RealityConfig{}})
}

func TestWaylineEligibility(t *testing.T) {
	o := VlessOption{TLS: true, Flow: "xtls-rprx-vision", Server: "1.1.1.1", Network: "tcp"}
	for _, s := range []string{"127.0.0.1", "198.18.0.8", "192.168.1.4", "localhost", "test.local", "::1", "fc00::a", "::ffff:10.0.0.1", "100.64.0.2", "2001:db8::1", "2001::7f00:1", "2002:7f00:1::"} {
		o.Server = s
		if PreconnectNode(warmVless(&o)) != nil {
			t.Fatal(s)
		}
	}
	o.Server = "1.1.1.1"
	for _, change := range []func(*VlessOption){
		func(a *VlessOption) { a.Network = "grpc" }, func(a *VlessOption) { a.Network = "xhttp" },
		func(a *VlessOption) { a.TFO = true }, func(a *VlessOption) { a.DialerProxy = "hop" },
		func(a *VlessOption) { a.DialerForAPI = dialer.NewDialer() },
	} {
		tmp := o
		change(&tmp)
		if PreconnectNode(warmVless(&tmp)) != nil {
			t.Fatal("an ineligible node was accepted")
		}
	}
	for _, s := range []string{"1.1.1.1", "2606:4700:4700::1111", "exit.example.com"} {
		o.Server = s
		o.ProviderName = "remote"
		if PreconnectNode(warmVless(&o)) == nil {
			t.Fatal("a single-hop subscription exit was excluded")
		}
	}
}

func TestWaylineLazyPool(t *testing.T) {
	baseline := len(spareBudget)
	for _, provider := range []string{"", "remote"} {
		o := VlessOption{TLS: true, Flow: "xtls-rprx-vision", Server: "1.1.1.1", Network: "tcp"}
		o.ProviderName = provider
		v := warmVless(&o).(*WarmNode)
		m := C.Metadata{NetWork: C.TCP, Type: C.SOCKS5}
		if v.warmPool(&m) != nil {
			t.Fatal("URL test allocated a pool")
		}
		m.SrcPort = 9000
		m.SrcIP = netip.MustParseAddr("127.0.0.1")
		m.Type = C.INNER
		if v.warmPool(&m) != nil {
			t.Fatal("internal traffic allocated a pool")
		}
		m.Type = C.TUN
		m.NetWork = C.UDP
		if v.warmPool(&m) != nil || v.warm.Load() != nil {
			t.Fatal("background or UDP traffic allocated a pool")
		}
		m.NetWork = C.TCP
		var wg sync.WaitGroup
		var pools [24]*sparePool
		for i := range pools {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				req := m
				if i%2 == 0 {
					req.Type = C.SOCKS5
					req.InName = "clashfast:global"
				}
				pools[i] = v.warmPool(&req)
			}(i)
		}
		wg.Wait()
		for _, p := range pools {
			if p == nil || p != pools[0] {
				t.Fatal("foreground traffic did not share a single exit pool")
			}
		}
		if len(spareBudget) != baseline || pools[0].dialing != 0 || len(pools[0].ready) != 0 {
			t.Fatal("an unconfirmed foreground dial started speculative work")
		}
		v.retireWarmPool()
		if v.warmPool(&m) != nil || !pools[0].closed {
			t.Fatal("retired exit can still warm")
		}
		late := warmVless(&o).(*WarmNode)
		late.retireWarmPool()
		if late.warmPool(&m) != nil {
			t.Fatal("first use raced with retirement")
		}
	}
}

func TestWaylinePreconnectNodeDoesNotActivateOrRetainAdapter(t *testing.T) {
	opt := VlessOption{TLS: true, Flow: "xtls-rprx-vision", Server: "1.1.1.1", Network: "tcp"}
	v := warmVless(&opt).(*WarmNode)
	owner := NewAutoCloseProxyAdapter(v)
	defer owner.Close()
	if PreconnectNode(owner) != v || PreconnectNode(v) != v || PreconnectNode(nil) != nil || PreconnectNode(NewDirect()) != nil {
		t.Fatal("expected only the compatible VLESS adapter")
	}
	capacity, rows := SnapshotPreconnect([]*WarmNode{PreconnectNode(owner)})
	if capacity != 300 || len(rows) != 1 || rows[0] != (PreconnectStats{}) || v.warm.Load() != nil {
		t.Fatal("listing created speculative work", rows)
	}
	opt.DialerProxy = "hop"
	if PreconnectNode(warmVless(&opt)) != nil {
		t.Fatal("multi-hop exit exposed as compatible")
	}
	opt.DialerProxy = ""
	p := v.warmPool(&C.Metadata{NetWork: C.TCP, Type: C.SOCKS5, SrcIP: netip.MustParseAddr("127.0.0.1"), SrcPort: 9090})
	if p == nil {
		t.Fatal("snapshot disabled future activation")
	}
	p.hits.Add(8)
	_, rows = SnapshotPreconnect([]*WarmNode{PreconnectNode(owner)})
	if rows[0].Hits != 8 {
		t.Fatal("wrapped adapter lost counters")
	}
	if err := owner.Close(); err != nil || !p.closed || v.warm.Load() != nil {
		t.Fatal("owner failed to retire pool", err)
	}
}

// The controlled dialer returns sockets without ever connecting to its argument.
type warmResolver struct {
	resolver.Resolver
	answers []netip.Addr
	queries int
}

func (*warmResolver) Invalid() bool { return true }
func (r *warmResolver) LookupIPv4(context.Context, string) ([]netip.Addr, error) {
	r.queries++
	return r.answers, nil
}
func (r *warmResolver) LookupIP(ctx context.Context, host string) ([]netip.Addr, error) {
	return r.LookupIPv4(ctx, host)
}

func TestWaylineGuardedDial(t *testing.T) {
	r := &warmResolver{}
	var targets []string
	d := dialer.NewDialer(dialer.WithResolver(r), dialer.WithNetDialer(dialer.NetDialerFunc(func(_ context.Context, _, address string) (net.Conn, error) {
		targets = append(targets, address)
		return nil, errors.New("controlled dial")
	})))
	for _, ip := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "198.18.1.1", "::ffff:127.0.0.1", "fc00::1"} {
		r.answers = []netip.Addr{netip.MustParseAddr("1.1.1.1"), netip.MustParseAddr(ip)}
		if _, err := d.DialPreconnect(context.Background(), "example.com:443", waylinePublic); err == nil || len(targets) > 0 {
			t.Fatal("mixed DNS answer reached dialer", targets)
		}
	}
	r.answers = []netip.Addr{netip.MustParseAddr("1.1.1.1"), netip.MustParseAddr("8.8.8.8")}
	r.queries = 0
	d.DialPreconnect(context.Background(), "example.com:443", waylinePublic)
	if len(targets) != 1 || targets[0] != "1.1.1.1:443" || r.queries != 1 {
		t.Fatal("not pinned to exactly one public DNS answer", targets, r.queries)
	}
}

func TestWaylineSelectWithoutHeat(t *testing.T) {
	var d testDials
	n := &WarmNode{ProxyAdapter: NewDirect(), prepare: d.dial}
	owner := NewAutoCloseProxyAdapter(n)
	defer owner.Close()
	for i := 0; i < 50; i++ {
		SelectPreconnect(owner)
	}
	p := n.warm.Load()
	if p == nil {
		t.Fatal("selection did not trigger pool")
	}
	defer stopPools(t, p)
	waitSize(t, p, 20)
	p.mu.Lock()
	heat := p.heat(time.Now())
	p.mu.Unlock()
	_, rows := SnapshotPreconnect([]*WarmNode{n})
	if rows[0] != (PreconnectStats{Ready: 20}) || heat != 0 || d.calls.Load() != 20 {
		t.Fatal(rows, heat, d.calls.Load())
	}
	owner.(interface{ RetireWarmPool() }).RetireWarmPool()
	SelectPreconnect(owner)
	if n.warm.Load() != nil || d.closed.Load() != 20 {
		t.Fatal("selection reactivated retired pool")
	}
}
