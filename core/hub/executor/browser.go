package executor

import (
	"encoding/hex"
	"net"
	"os"
	"strings"
	"sync/atomic"
	"time"

	"github.com/metacubex/bbolt"
	"github.com/metacubex/mihomo/adapter/inbound"
	"github.com/metacubex/mihomo/adapter/outbound"
	"github.com/metacubex/mihomo/component/geodata"
	"github.com/metacubex/mihomo/component/profile/cachefile"
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/rules/common"
	"github.com/metacubex/mihomo/transport/socks5"
	"github.com/metacubex/mihomo/tunnel"
)

const (
	browserLeaseTTL       = 2 * time.Minute // 30s heartbeats, allow delayed alarms
	browserSweep          = 5 * time.Second
	maxBrowserBindings    = 128
	maxBrowserConnections = 512
	maxBrowserTotal       = 2048
)

type BrowserBinding struct {
	Mode string
	ID   string
}

func (b BrowserBinding) Valid() bool {
	if b.Mode == "system" {
		return b.ID == ""
	}
	if (b.Mode != "global" && b.Mode != "smart") || len(b.ID) != 64 || strings.ToLower(b.ID) != b.ID {
		return false
	}
	_, err := hex.DecodeString(b.ID)
	return err == nil
}

type BrowserPort struct {
	Version int  `json:"version"`
	Ready   bool `json:"ready"`
	Port    *int `json:"port"`
}

type browserLease struct {
	binding  BrowserBinding
	listener net.Listener
	port     int
	expires  time.Time
	conns    map[net.Conn]struct{}
	closed   atomic.Bool
}

// All state except closed is under the executor mutex. This serializes binds
// with complete config replacements. No lock is held during a handshake, DNS
// lookup, upstream dial or data transfer.
type browserManager struct {
	db          *bbolt.DB
	secret      []byte
	snapshot    *browserSnapshot
	region      C.Rule
	leases      map[BrowserBinding]*browserLease
	timer       *time.Timer
	connections int
	stopped     bool
	listen      func(string, string) (net.Listener, error)
}

var browser = browserManager{listen: net.Listen}

func (b *browserManager) ensureRegion() bool {
	if b.region != nil {
		return true
	}
	// Merely listing nodes must not load GeoIP or initiate a download.
	path := C.Path.MMDB()
	if geodata.GeodataMode() {
		path = C.Path.GeoIP()
	}
	if stat, err := os.Stat(path); err != nil || !stat.Mode().IsRegular() {
		return false
	}
	region, err := common.NewGEOIP("cn", "DIRECT", false, true)
	if err != nil {
		return false
	}
	b.region = region
	return true
}

func (b *browserManager) reload() {
	b.snapshot, b.region = nil, nil
	if len(b.leases) == 0 {
		return
	}
	// Only restore a classifier if an existing smart binding needs it.
	for key, lease := range b.leases {
		if key.Mode == "smart" && !b.ensureRegion() {
			b.close(lease)
		}
	}
	b.refresh()
}

func (b *browserManager) refresh() bool {
	if b.stopped {
		return false
	}
	if b.secret == nil {
		if b.db == nil {
			b.db = cachefile.Cache().DB
		}
		secret, err := browserSecret(b.db)
		if err != nil {
			return false
		}
		b.secret = secret
	}
	providers := tunnel.Providers()
	if b.snapshot.current(providers) {
		return true
	}
	b.snapshot = newSnapshot(b.secret, tunnel.Proxies(), providers)
	if b.snapshot == nil {
		return false
	}
	for key, lease := range b.leases {
		if _, found := b.snapshot.refs[key.ID]; !found && key.Mode != "system" {
			b.close(lease)
		}
	}
	return true
}

func BindBrowser(input BrowserBinding) BrowserPort {
	if !input.Valid() || tunnel.Status() != tunnel.Running {
		return BrowserPort{Version: 3}
	}
	mux.Lock()
	defer mux.Unlock()
	return browser.bind(input)
}

func (b *browserManager) bind(input BrowserBinding) BrowserPort {
	unavailable := BrowserPort{Version: 3}
	if !input.Valid() || !b.refresh() {
		return unavailable
	}
	if input.Mode != "system" && b.snapshot.resolve(input.ID, tunnel.Proxies(), tunnel.Providers()) == nil {
		return unavailable
	}
	if input.Mode == "smart" && !b.ensureRegion() {
		return unavailable
	}
	now := time.Now()
	lease := b.leases[input]
	if lease != nil && (lease.closed.Load() || !now.Before(lease.expires)) {
		b.close(lease)
		lease = nil
	}
	newBinding := lease == nil
	if newBinding {
		if len(b.leases) >= maxBrowserBindings {
			return unavailable
		}
		lease = b.open(input)
		if lease == nil {
			return unavailable
		}
		if b.leases == nil {
			b.leases = make(map[BrowserBinding]*browserLease)
		}
		b.leases[input] = lease
		go b.accept(lease)
		b.schedule()
	}
	// Loading GeoIP and reserving a port may have taken time. Revalidate
	// before confirming the bind in case a provider changed meanwhile.
	if !b.refresh() || b.leases[input] != lease || lease.closed.Load() {
		b.close(lease)
		return unavailable
	}
	// bindV3 is also the heartbeat. Only a newly committed lease is a
	// selection, and system mode has no specific outgoing transport.
	if newBinding && input.Mode != "system" {
		selected := b.snapshot.resolve(input.ID, tunnel.Proxies(), tunnel.Providers())
		if selected == nil {
			b.close(lease)
			return unavailable
		}
		outbound.SelectPreconnect(selected.Adapter())
	}
	lease.expires = time.Now().Add(browserLeaseTTL)
	port := lease.port
	return BrowserPort{Version: 3, Ready: true, Port: &port}
}

func (b *browserManager) open(input BrowserBinding) *browserLease {
	for attempt := 0; attempt < 32; attempt++ {
		listener, err := b.listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return nil
		}
		addr, ok := listener.Addr().(*net.TCPAddr)
		if !ok || addr.IP.String() != "127.0.0.1" || addr.Port < 1024 || addr.Port > 65535 || addr.Port == 18643 || addr.Port == 18644 {
			_ = listener.Close()
			continue
		}
		claimed, err := claimBrowserPort(b.db, addr.Port, input)
		if err != nil || !claimed {
			_ = listener.Close()
			if err != nil {
				return nil
			}
			continue
		}
		return &browserLease{binding: input, listener: listener, port: addr.Port, conns: make(map[net.Conn]struct{})}
	}
	return nil
}

func (b *browserManager) close(lease *browserLease) {
	if b.leases[lease.binding] != lease {
		return // a late accept error must not tear down its successor
	}
	delete(b.leases, lease.binding)
	lease.closed.Store(true)
	_ = lease.listener.Close()
	for conn := range lease.conns {
		_ = conn.Close()
	}
}

func (b *browserManager) shutdown() {
	b.stopped = true
	if b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
	for _, lease := range b.leases {
		b.close(lease)
	}
}

func (b *browserManager) schedule() {
	if b.timer != nil || b.stopped || len(b.leases) == 0 {
		return
	}
	b.timer = time.AfterFunc(browserSweep, func() {
		mux.Lock()
		defer mux.Unlock()
		b.timer = nil
		b.sweep(time.Now())
		b.schedule()
	})
}

func (b *browserManager) sweep(now time.Time) {
	for _, lease := range b.leases {
		if !now.Before(lease.expires) || lease.closed.Load() {
			b.close(lease)
		}
	}
	if len(b.leases) > 0 {
		b.refresh() // close removed provider exits, including idle connections
	}
}

func (b *browserManager) active(lease *browserLease) bool {
	return b.leases[lease.binding] == lease && !lease.closed.Load() && time.Now().Before(lease.expires)
}

func (b *browserManager) accept(lease *browserLease) {
	for {
		conn, err := lease.listener.Accept()
		if err != nil {
			lease.closed.Store(true)
			mux.Lock()
			b.close(lease)
			mux.Unlock()
			return
		}
		mux.Lock()
		allow := b.active(lease) && len(lease.conns) < maxBrowserConnections && b.connections < maxBrowserTotal
		if allow {
			lease.conns[conn] = struct{}{}
			b.connections++
		}
		mux.Unlock()
		if !allow {
			_ = conn.Close()
			continue
		}
		go b.handle(lease, conn)
	}
}

func (b *browserManager) handle(lease *browserLease, conn net.Conn) {
	defer func() {
		_ = conn.Close()
		mux.Lock()
		delete(lease.conns, conn)
		b.connections--
		mux.Unlock()
	}()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	target, command, _, err := socks5.ServerHandshake(conn, nil)
	if err != nil || command != socks5.CmdConnect {
		return
	}
	_ = conn.SetDeadline(time.Time{})
	_, metadata := inbound.NewSocket(target, conn, C.SOCKS5, inbound.WithInName("clashfast:"+lease.binding.Mode))
	if lease.binding.Mode == "system" {
		mux.Lock()
		active := b.active(lease)
		mux.Unlock()
		if active {
			tunnel.Tunnel.HandleTCPConn(conn, metadata)
		}
		return
	}
	tunnel.HandleBrowserTCP(conn, metadata, func() (C.Proxy, C.Rule) {
		// Resolve after sniffing and re-check the provider version. A missing
		// identity must never fall through to the default route or a name.
		mux.Lock()
		defer mux.Unlock()
		if !b.refresh() || !b.active(lease) {
			return nil, nil
		}
		var region C.Rule
		if lease.binding.Mode == "smart" {
			region = b.region
			if region == nil {
				return nil, nil
			}
		}
		return b.snapshot.resolve(lease.binding.ID, tunnel.Proxies(), tunnel.Providers()), region
	})
}
