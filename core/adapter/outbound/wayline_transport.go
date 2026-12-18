// Mozilla Public License 2.0
package outbound

import (
	"context"
	"net"
	"net/netip"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/metacubex/mihomo/component/dialer"
	"github.com/metacubex/mihomo/component/resolver"
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/log"
)

// WarmNode owns one direct exit. Its background operation accepts no target
// metadata. The endpoint and transport options never come from an IPC caller.
type WarmNode struct {
	ProxyAdapter
	warmOnce sync.Once
	warm     atomic.Pointer[sparePool]
	prepare  func(context.Context) (net.Conn, error)
	finish   func(context.Context, net.Conn, *C.Metadata) (net.Conn, error)
}

type streamAdapter interface {
	ProxyAdapter
	StreamConnContext(context.Context, net.Conn, *C.Metadata) (net.Conn, error)
}

// WithPreconnect only decorates transports which use a single independent TCP
// socket per foreground stream. Never intercept a multiplexor or proxy chain.
func WithPreconnect(adapter ProxyAdapter) ProxyAdapter {
	a, ok := adapter.(streamAdapter)
	if !ok {
		return adapter
	}
	var base *Base
	var options BasicOption
	var handshake func(context.Context, net.Conn) (net.Conn, error)
	finish := a.StreamConnContext
	switch v := a.(type) {
	case *Vless:
		o := v.option
		if !singleTCP(o.Network) {
			return adapter
		}
		base, options = v.Base, o.BasicOption
		if plainTCP(o.Network) && o.TLS && o.Certificate == "" && o.PrivateKey == "" &&
			v.shadowTLSConfig == nil && v.restlsConfig == nil && v.jlsConfig == nil {
			handshake = func(ctx context.Context, c net.Conn) (net.Conn, error) { return v.streamTLSConn(ctx, c, false) }
			finish = v.streamConnContext
		}
	case *Vmess:
		o := v.option
		if !singleTCP(o.Network) || o.TLSMirrorOpts.PrimaryKey != "" {
			return adapter
		}
		base, options = v.Base, o.BasicOption
		if plainTCP(o.Network) && o.TLS && o.Certificate == "" && o.PrivateKey == "" &&
			v.shadowTLSConfig == nil && v.restlsConfig == nil && v.jlsConfig == nil {
			handshake = func(ctx context.Context, c net.Conn) (net.Conn, error) { return v.streamTLSConn(ctx, c, false) }
			finish = v.streamConnContext
		}
	case *Trojan:
		o := v.option
		if !plainTCP(o.Network) && o.Network != "ws" {
			return adapter
		}
		base, options = v.Base, o.BasicOption
		if plainTCP(o.Network) && o.Certificate == "" && o.PrivateKey == "" &&
			v.shadowTLSConfig == nil && v.restlsConfig == nil && v.jlsConfig == nil {
			handshake, finish = v.streamTLSConn, v.streamConnContext
		}
	case *Http:
		base, options = v.Base, v.option.BasicOption
		if v.tlsConfig != nil && v.option.Certificate == "" && v.option.PrivateKey == "" {
			handshake, finish = v.streamTLSConn, v.streamConnContext
		}
	case *Socks5:
		base, options = v.Base, v.option.BasicOption
		if v.tls && v.option.Certificate == "" && v.option.PrivateKey == "" {
			handshake, finish = v.streamTLSConn, v.streamConnContext
		}
	case *ShadowSocks:
		if v.kcptunClient != nil || v.option.Plugin != "" {
			return adapter
		}
		base, options = v.Base, v.option.BasicOption
	case *ShadowSocksR:
		base, options = v.Base, v.option.BasicOption
	case *Snell:
		if v.reuse {
			return adapter
		}
		base, options = v.Base, v.option.BasicOption
	default:
		return adapter
	}
	if options.DialerForAPI != nil || options.DialerProxy != "" || options.TFO || !eligibleEndpoint(base.addr) {
		return adapter
	}
	d, ok := base.dialer.(dialer.Dialer)
	if !ok {
		return adapter
	}
	return &WarmNode{
		ProxyAdapter: adapter,
		prepare: func(ctx context.Context) (net.Conn, error) {
			raw, err := d.DialPreconnect(ctx, base.addr, func(ip netip.Addr) bool {
				return waylinePublic(ip) && !resolver.IsFakeIP(ip) && !resolver.IsFakeBroadcastIP(ip)
			})
			if err != nil || handshake == nil {
				return raw, err
			}
			ready, err := handshake(ctx, raw)
			if err != nil {
				_ = raw.Close()
				return nil, err
			}
			return ready, nil
		},
		finish: finish,
	}
}

func plainTCP(network string) bool { return network == "" || network == "tcp" }

// WebSocket and HTTP framing, including any early data, wait for a real
// request. Only their independent underlying TCP connection is pre-opened.
func singleTCP(network string) bool {
	return plainTCP(network) || network == "ws" || network == "http" || network == "h2"
}

func eligibleEndpoint(addr string) bool {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		return false
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		return waylinePublic(ip)
	}
	// Resolve only when a spare is actually scheduled. Every answer is
	// checked again after hosts and resolver overrides, before TCP connect.
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if len(host) > 253 || !strings.Contains(host, ".") || strings.ContainsAny(host, ":/% \\[]\t\n\r") {
		return false
	}
	for _, suffix := range []string{".local", ".localdomain", ".localhost", ".lan", ".home.arpa", ".internal", ".onion"} {
		if strings.HasSuffix(host, suffix) {
			return false
		}
	}
	return true
}

var publicIPv6 = netip.MustParsePrefix("2000::/3")

var excludedNetworks = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}

func waylinePublic(ip netip.Addr) bool {
	if ip.Zone() != "" {
		return false
	}
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !publicIPv6.Contains(ip)) {
		return false
	}
	for _, block := range excludedNetworks {
		if block.Contains(ip) {
			return false
		}
	}
	return true
}

func (n *WarmNode) pool() *sparePool {
	n.warmOnce.Do(func() { n.warm.Store(newSparePool(maxTotal)) })
	return n.warm.Load()
}

func (n *WarmNode) warmPool(m *C.Metadata) *sparePool {
	if m.NetWork != C.TCP || m.Type == C.INNER || !m.SourceValid() {
		return nil
	}
	return n.pool()
}

func (n *WarmNode) retireWarmPool() {
	n.warmOnce.Do(func() {})
	n.warm.Swap(nil).close()
}

func (n *WarmNode) Close() error {
	n.retireWarmPool()
	return n.ProxyAdapter.Close()
}

// SelectPreconnect is only called on a confirmed user pick or new browser
// binding. It never blocks on DNS, TCP or a handshake.
func SelectPreconnect(a C.ProxyAdapter) {
	defer runtime.KeepAlive(a)
	if n := PreconnectNode(a); n != nil {
		if pool := n.pool(); pool != nil {
			pool.activate(n.prepare, false)
		}
	}
}

func (n *WarmNode) DialContext(ctx context.Context, m *C.Metadata) (C.Conn, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	pool := n.warmPool(m)
	if pool == nil {
		return n.ProxyAdapter.DialContext(ctx, m)
	}
	ready := pool.take()
	var c C.Conn
	if ready == nil {
		pool.misses.Add(1)
		// Keep the original DNS, race/fallback and protocol path on a miss.
		conn, err := n.ProxyAdapter.DialContext(ctx, m)
		if err != nil {
			return nil, err
		}
		c = conn
	} else {
		pool.hits.Add(1)
		// Never retry after handing over a socket. The protocol may already
		// have transmitted its target or part of the foreground payload.
		stream, err := n.finish(ctx, ready, m)
		if err != nil {
			_ = ready.Close()
			return nil, err
		}
		c = NewConn(stream, n.ProxyAdapter)
	}
	log.Debugln("[clashfast] preconnect hit=%t hits=%d misses=%d", ready != nil, pool.hits.Load(), pool.misses.Load())
	pool.fill(n.prepare)
	return c, nil
}
