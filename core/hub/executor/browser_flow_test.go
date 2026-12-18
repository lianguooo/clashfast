package executor

import (
	"context"
	"io"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/metacubex/mihomo/adapter/outbound"
	"github.com/metacubex/mihomo/adapter/provider"
	C "github.com/metacubex/mihomo/constant"
	P "github.com/metacubex/mihomo/constant/provider"
	"github.com/metacubex/mihomo/rules/common"
	"github.com/metacubex/mihomo/transport/socks5"
	"github.com/metacubex/mihomo/tunnel"
)

func TestWaylineBrowserInlineProvider(t *testing.T) {
	p, err := provider.ParseProxyProvider("inline", map[string]any{
		"type":    "inline",
		"payload": []any{map[string]any{"type": "socks5", "name": "one", "server": "192.0.2.42", "port": 1080, "password": "secret", "smux": map[string]any{"enabled": false}}},
	}, tunnel.Tunnel)
	if err != nil {
		t.Fatal(err)
	}
	defer p.(*provider.InlineProvider).Close()
	providers := map[string]P.ProxyProvider{"inline": p}
	s := newSnapshot([]byte("fixture"), nil, providers)
	if len(s.nodes) != 1 || s.nodes[0].Source != "inline" || s.nodes[0].Name != "one" || s.resolve(s.nodes[0].ID, nil, providers) != p.Proxies()[0] {
		t.Fatal("inline parser lost provider identity")
	}
}

func TestWaylineBrowserSensitiveLabels(t *testing.T) {
	p, err := provider.ParseProxyProvider("token-abcd", map[string]any{
		"type":    "inline",
		"payload": []any{map[string]any{"type": "socks5", "name": "secret-abcd", "server": "192.0.2.42", "port": 1080, "password": "abcd"}},
	}, tunnel.Tunnel)
	if err != nil {
		t.Fatal(err)
	}
	defer p.(*provider.InlineProvider).Close()
	s := newSnapshot([]byte("fixture"), nil, map[string]P.ProxyProvider{"token-abcd": p})
	if len(s.nodes) != 1 || strings.Contains(s.nodes[0].Name, "abcd") || strings.Contains(s.nodes[0].Source, "abcd") {
		t.Fatal("credential appeared in display labels")
	}
}

// Both sides use net.Pipe. TCP addresses exercise the real SOCKS metadata and
// tunnel relay path without listening or connecting to any system network.
type browserPipe struct{ net.Conn }

func (browserPipe) LocalAddr() net.Addr { return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 39317} }
func (browserPipe) RemoteAddr() net.Addr {
	return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 29317}
}

type browserFlowProxy struct {
	C.Proxy
	marker string
}

func (p *browserFlowProxy) BrowserIdentity() ([32]byte, bool, bool) {
	return p.Proxy.(interface{ BrowserIdentity() ([32]byte, bool, bool) }).BrowserIdentity()
}
func (p *browserFlowProxy) DialContext(_ context.Context, m *C.Metadata) (C.Conn, error) {
	left, right := net.Pipe()
	go func() {
		defer right.Close()
		_, _ = io.WriteString(right, p.marker)
	}()
	return outbound.NewConn(left, p), nil
}

func TestWaylineBrowserSOCKSFlow(t *testing.T) {
	selected := &browserFlowProxy{browserTestNode(t, "same", "dynamic"), "node"}
	system := &browserFlowProxy{browserTestNode(t, "same", "static"), "base"}
	provider := &browserProvider{kind: P.HTTP, nodes: []C.Proxy{selected}}
	original, originalProviders := tunnel.UpdateProxies(map[string]C.Proxy{"DIRECT": system, "same": system}, map[string]P.ProxyProvider{"test": provider})
	defer tunnel.UpdateProxies(original, originalProviders)
	defer tunnel.SetMode(tunnel.Mode())
	tunnel.SetMode(tunnel.Direct)
	tunnel.OnRunning()
	defer tunnel.OnSuspend()

	region, err := common.NewIPCIDR("192.0.2.0/24", "DIRECT")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ mode, addr, want string }{
		{"global", "192.0.2.1:443", "node"},
		{"smart", "198.51.100.1:443", "node"},
		{"smart", "192.0.2.1:443", "base"},
		{"system", "198.51.100.1:443", "base"},
	} {
		b := &browserManager{secret: []byte("fixture"), region: region, connections: 1}
		if !b.refresh() {
			t.Fatal("snapshot not ready")
		}
		binding := BrowserBinding{Mode: tc.mode}
		if tc.mode != "system" {
			for _, n := range b.snapshot.nodes {
				if n.Source == "test" {
					binding.ID = n.ID
				}
			}
			if strings.TrimSpace(binding.ID) == "" {
				t.Fatal("missing provider node")
			}
		}
		server, client := net.Pipe()
		conn := browserPipe{server}
		lease := &browserLease{binding: binding, expires: time.Now().Add(time.Minute), conns: map[net.Conn]struct{}{conn: {}}}
		b.leases = map[BrowserBinding]*browserLease{binding: lease}
		done := make(chan struct{})
		go func() {
			defer close(done)
			b.handle(lease, conn)
		}()
		_ = client.SetDeadline(time.Now().Add(3 * time.Second))
		if _, err := socks5.ClientHandshake(client, socks5.ParseAddr(tc.addr), socks5.CmdConnect, nil); err != nil {
			_ = client.Close()
			t.Fatal(err)
		}
		got := make([]byte, len(tc.want))
		_, err := io.ReadFull(client, got)
		_ = client.Close()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("relay not released")
		}
		if err != nil || string(got) != tc.want {
			t.Fatalf("%s %s: got %q err %v, expected %s", tc.mode, tc.addr, got, err, tc.want)
		}
	}
}
