package outbound

import (
	tlsC "github.com/metacubex/mihomo/component/tls"
	C "github.com/metacubex/mihomo/constant"
	"net/netip"
	"sync"
	"testing"
)

func TestWaylineEligibility(t *testing.T) {
	o := VlessOption{Warm: true, TLS: true, Flow: "xtls-rprx-vision", Server: "1.1.1.1", Network: "tcp"}
	v := Vless{option: &o, realityConfig: &tlsC.RealityConfig{}}
	if !v.eligibleForWarmPool() {
		t.Fatal("expected a public Vision node")
	}
	for _, s := range []string{"127.0.0.1", "198.18.0.8", "192.168.1.4", "host.test", "::1", "fc00::a", "::ffff:10.0.0.1", "100.64.0.2"} {
		o.Server = s
		if v.eligibleForWarmPool() {
			t.Fatal(s)
		}
	}
	o.Server = "1.1.1.1"
	for _, change := range []func(*VlessOption){
		func(a *VlessOption) { a.Network = "grpc" }, func(a *VlessOption) { a.Warm = false }, func(a *VlessOption) { a.TLS = false }, func(a *VlessOption) { a.Flow = "" }, func(a *VlessOption) { a.TFO = true }, func(a *VlessOption) { a.DialerProxy = "hop" }, func(a *VlessOption) { a.Encryption = "test" },
	} {
		tmp := o
		change(&tmp)
		v.option = &tmp
		if v.eligibleForWarmPool() {
			t.Fatal("an ineligible node was accepted")
		}
	}
	o.ProviderName = "remote"
	v.option = &o
	if !v.eligibleForWarmPool() {
		t.Fatal("a single-hop subscription exit was excluded")
	}
}

func TestWaylineLazyPool(t *testing.T) {
	baseline := len(spareBudget)
	for _, provider := range []string{"", "remote"} {
		o := VlessOption{Warm: true, TLS: true, Flow: "xtls-rprx-vision", Server: "1.1.1.1", Network: "tcp"}
		o.ProviderName = provider
		v := &Vless{option: &o, realityConfig: &tlsC.RealityConfig{}}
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
		late := &Vless{option: &o, realityConfig: &tlsC.RealityConfig{}}
		late.retireWarmPool()
		if late.warmPool(&m) != nil {
			t.Fatal("first use raced with retirement")
		}
	}
}

func TestWaylinePreconnectNodeDoesNotActivateOrRetainAdapter(t *testing.T) {
	opt := VlessOption{Warm: true, TLS: true, Flow: "xtls-rprx-vision", Server: "1.1.1.1", Network: "tcp"}
	v := &Vless{Base: &Base{name: "fixture"}, option: &opt, realityConfig: &tlsC.RealityConfig{}}
	owner := NewAutoCloseProxyAdapter(v)
	defer owner.Close()
	if PreconnectNode(owner) != v || PreconnectNode(v) != v || PreconnectNode(nil) != nil || PreconnectNode(NewDirect()) != nil {
		t.Fatal("expected only the compatible VLESS adapter")
	}
	capacity, rows := SnapshotPreconnect([]*Vless{PreconnectNode(owner)})
	if capacity != 300 || len(rows) != 1 || rows[0] != (PreconnectStats{}) || v.warm.Load() != nil {
		t.Fatal("listing created speculative work", rows)
	}
	opt.DialerProxy = "hop"
	if PreconnectNode(owner) != nil {
		t.Fatal("multi-hop exit exposed as compatible")
	}
	opt.DialerProxy = ""
	p := v.warmPool(&C.Metadata{NetWork: C.TCP, Type: C.SOCKS5, SrcIP: netip.MustParseAddr("127.0.0.1"), SrcPort: 9090})
	if p == nil {
		t.Fatal("snapshot disabled future activation")
	}
	p.hits.Add(8)
	_, rows = SnapshotPreconnect([]*Vless{PreconnectNode(owner)})
	if rows[0].Hits != 8 {
		t.Fatal("wrapped adapter lost counters")
	}
	if err := owner.Close(); err != nil || !p.closed || v.warm.Load() != nil {
		t.Fatal("owner failed to retire pool", err)
	}
}
