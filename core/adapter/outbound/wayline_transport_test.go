//go:build darwin || linux

package outbound

import (
	"bufio"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"sync/atomic"
	"testing"
	"time"

	"github.com/metacubex/mihomo/component/ca"
	"github.com/metacubex/mihomo/component/dialer"
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/transport/socks5"
)

type warmPeer struct{ net.Conn }

func (warmPeer) LocalAddr() net.Addr { return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 9000} }

// Unix socket pairs exercise the actual CONNECT / SOCKS wire protocol.
// No listener, DNS query or external network is involved.
func TestWaylinePreparedTransports(t *testing.T) {
	for _, kind := range []string{"http", "socks5"} {
		t.Run(kind, func(t *testing.T) {
			const count = baseSpares + 1
			clients := make(chan net.Conn, count)
			peers := map[net.Conn]net.Conn{}
			for i := 0; i < count; i++ {
				c, peer := pair(t)
				clients <- c
				peers[c] = peer
			}
			close(clients)
			var dials atomic.Int32
			d := dialer.NewDialer(dialer.WithNetDialer(dialer.NetDialerFunc(func(ctx context.Context, network, address string) (net.Conn, error) {
				if address != "1.1.1.1:9000" {
					return nil, fmt.Errorf("unexpected endpoint %s", address)
				}
				dials.Add(1)
				c := <-clients
				if c == nil {
					return nil, errors.New("unexpected extra dial")
				}
				return c, nil
			})))
			var a ProxyAdapter
			if kind == "http" {
				h, err := NewHttp(HttpOption{Name: "first", Server: "1.1.1.1", Port: 9000, UserName: "test", Password: "fixture"})
				if err != nil {
					t.Fatal(err)
				}
				h.dialer = d
				a = h
			} else {
				s, err := NewSocks5(Socks5Option{Name: "first", Server: "1.1.1.1", Port: 9000})
				if err != nil {
					t.Fatal(err)
				}
				s.dialer = d
				a = s
			}
			owner := NewAutoCloseProxyAdapter(WithPreconnect(a))
			defer owner.Close()
			SelectPreconnect(owner)
			n := PreconnectNode(owner)
			if n == nil || n.warm.Load() == nil {
				t.Fatal("missing pool")
			}
			p := n.warm.Load()
			defer stopPools(t, p)
			waitSize(t, p, baseSpares)
			p.mu.Lock()
			first := peers[p.ready[0].conn]
			p.mu.Unlock()
			for _, peer := range peers {
				if err := peer.SetReadDeadline(time.Now().Add(time.Millisecond)); err != nil {
					t.Fatal(err)
				}
				var b [1]byte
				_, err := peer.Read(b[:])
				if x, ok := err.(net.Error); !ok || !x.Timeout() {
					t.Fatalf("preparation sent application bytes: %v", err)
				}
				if err = peer.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
					t.Fatal(err)
				}
			}
			handshake := make(chan error, 1)
			go func() {
				if kind == "http" {
					req, err := http.ReadRequest(bufio.NewReader(first))
					if err == nil && (req.Method != "CONNECT" || req.Host != "target.example.com:443" || req.Header.Get("Proxy-Authorization") == "") {
						err = errors.New("invalid CONNECT")
					}
					if err == nil {
						_, err = fmt.Fprint(first, "HTTP/1.1 200 Connection established\r\n\r\n")
					}
					handshake <- err
					return
				}
				addr, cmd, _, err := socks5.ServerHandshake(warmPeer{first}, nil)
				if err == nil && (cmd != socks5.CmdConnect || addr.String() != "target.example.com:443") {
					err = errors.New("invalid SOCKS5 request")
				}
				handshake <- err
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			c, err := owner.DialContext(ctx, &C.Metadata{Type: C.SOCKS5, NetWork: C.TCP, SrcPort: 3456, SrcIP: netip.MustParseAddr("127.0.0.1"), Host: "target.example.com", DstPort: 443})
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			if err = <-handshake; err != nil {
				t.Fatal(err)
			}
			waitSize(t, p, baseSpares)
			_, rows := SnapshotPreconnect([]*WarmNode{n})
			if rows[0] != (PreconnectStats{Ready: 20, Hits: 1}) || dials.Load() != count {
				t.Fatal(rows, dials.Load())
			}
		})
	}
}

func TestWaylinePreparedTLS(t *testing.T) {
	cert, key, fp, err := ca.NewRandomTLSKeyPair(ca.KeyPairTypeP256)
	if err != nil {
		t.Fatal(err)
	}
	pairKey, err := tls.X509KeyPair([]byte(cert), []byte(key))
	if err != nil {
		t.Fatal(err)
	}
	opts := HttpOption{Name: "https", Server: "1.1.1.1", SNI: "exit.example.com", Port: 443, TLS: true, Fingerprint: fp, UserName: "test", Password: "fixture"}
	h, err := NewHttp(opts)
	if err != nil {
		t.Fatal(err)
	}
	raw, serverRaw := pair(t)
	h.dialer = dialer.NewDialer(dialer.WithNetDialer(dialer.NetDialerFunc(func(context.Context, string, string) (net.Conn, error) { return raw, nil })))
	n := PreconnectNode(WithPreconnect(h))
	if n == nil {
		t.Fatal("HTTPS not eligible")
	}
	defer n.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	server := tls.Server(serverRaw, &tls.Config{Certificates: []tls.Certificate{pairKey}})
	done := make(chan error, 1)
	go func() { done <- server.HandshakeContext(ctx) }()
	ready, err := n.prepare(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer ready.Close()
	if err = <-done; err != nil {
		t.Fatal(err)
	}
	if server.ConnectionState().ServerName != "exit.example.com" || !socketUsable(ready) {
		t.Fatal("TLS did not complete with original SNI")
	}
	_ = server.SetReadDeadline(time.Now().Add(10 * time.Millisecond))
	var b [1]byte
	if _, err = server.Read(b[:]); err == nil || !errors.Is(err, context.DeadlineExceeded) && !isTimeout(err) {
		t.Fatal("CONNECT arrived during TLS preparation", err)
	}
	_ = server.SetReadDeadline(time.Now().Add(2 * time.Second))
	go func() {
		req, err := http.ReadRequest(bufio.NewReader(server))
		if err == nil && (req.Host != "target.example.com:443" || req.Header.Get("Proxy-Authorization") == "") {
			err = errors.New("CONNECT missing target or auth")
		}
		if err == nil {
			_, err = fmt.Fprint(server, "HTTP/1.1 200 Connection established\r\n\r\n")
		}
		done <- err
	}()
	if _, err = n.finish(ctx, ready, &C.Metadata{Host: "target.example.com", DstPort: 443}); err != nil {
		t.Fatal(err)
	}
	if err = <-done; err != nil {
		t.Fatal(err)
	}
}

func isTimeout(err error) bool { e, ok := err.(net.Error); return ok && e.Timeout() }
