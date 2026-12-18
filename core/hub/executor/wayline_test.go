package executor

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/metacubex/bbolt"
	"github.com/metacubex/mihomo/adapter"
	"github.com/metacubex/mihomo/adapter/outbound"
	C "github.com/metacubex/mihomo/constant"
	P "github.com/metacubex/mihomo/constant/provider"
	"github.com/metacubex/mihomo/rules/common"
	"github.com/metacubex/mihomo/tunnel"
)

type browserProvider struct {
	P.ProxyProvider
	kind  P.VehicleType
	rev   uint32
	nodes []C.Proxy
}

func (p *browserProvider) VehicleType() P.VehicleType { return p.kind }
func (p *browserProvider) Version() uint32            { return p.rev }
func (p *browserProvider) Proxies() []C.Proxy         { return p.nodes }

func browserTestNode(t *testing.T, name, password string) C.Proxy {
	t.Helper()
	p, err := adapter.ParseProxy(map[string]any{"type": "socks5", "name": name, "server": "192.0.2.42", "port": 9000, "username": "internal-user", "password": password})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = p.Close() })
	return p
}

func browserTestDB(t *testing.T) *bbolt.DB {
	t.Helper()
	db, err := bbolt.Open(filepath.Join(t.TempDir(), "browser.db"), 0600, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestWaylineBrowserCatalog(t *testing.T) {
	db := browserTestDB(t)
	key, err := browserSecret(db)
	if err != nil {
		t.Fatal(err)
	}
	key2, err := browserSecret(db)
	if err != nil || string(key) != string(key2) {
		t.Fatal("random key changed")
	}
	nodes := map[string]C.Proxy{"DIRECT": adapter.NewProxy(outbound.NewDirect())}
	for i := 0; i < 129; i++ {
		name := fmt.Sprintf("node %d", i)
		nodes[name] = browserTestNode(t, name, "never-return-this")
	}
	a := &browserProvider{kind: P.HTTP, nodes: []C.Proxy{nodes["node 1"]}}
	b := &browserProvider{kind: P.Inline, nodes: []C.Proxy{nodes["node 1"], browserTestNode(t, "192.0.2.42:9000", "test")}}
	providers := map[string]P.ProxyProvider{
		"https://example.invalid/secret": a,
		"second":                         b,
		"group":                          &browserProvider{kind: P.Compatible, nodes: a.nodes},
	}
	s := newSnapshot(key, nodes, providers)
	first, last := s.page(0), s.page(1)
	if !first.Ready || !first.More || len(first.Nodes) != 128 || len(last.Nodes) != 4 || last.More || first.Revision != last.Revision || len(first.Revision) != 64 {
		t.Fatal("invalid pagination")
	}
	if len(s.page(2147483647).Nodes) != 0 {
		t.Fatal("page overflow")
	}
	unique := map[string]bool{}
	for _, node := range s.nodes {
		if len(node.ID) != 64 || len(node.Name) == 0 || len(node.Name) > 512 || len(node.Source) == 0 || len(node.Source) > 128 || unique[node.ID] {
			t.Fatal("invalid public label or duplicate ID")
		}
		unique[node.ID] = true
		if s.resolve(node.ID, nodes, providers) == nil {
			t.Fatal("unresolvable ID")
		}
	}
	data, _ := json.Marshal(s.nodes)
	for _, secret := range []string{"192.0.2.42", "never-return-this", "internal-user", "example.invalid", "password", "server", "DIRECT"} {
		if strings.Contains(string(data), secret) {
			t.Fatal("catalog leaked sensitive or built-in data")
		}
	}
	oldID := s.nodes[0].ID
	b.nodes[0], b.nodes[1] = b.nodes[1], b.nodes[0]
	b.rev++
	if s.current(providers) || s.resolve(oldID, nodes, providers) != nil {
		t.Fatal("stale provider index accepted")
	}
	reordered := newSnapshot(key2, nodes, providers)
	if reordered.revision != s.revision {
		t.Fatal("reordering changed identity")
	}
	b.nodes[1] = browserTestNode(t, "node 1", "different-password")
	b.rev++
	changed := newSnapshot(key, nodes, providers)
	if changed.revision == s.revision {
		t.Fatal("same name credential swap kept identity")
	}
	key[0] ^= 1
	if newSnapshot(key, nodes, providers).revision == changed.revision {
		t.Fatal("cache identity not isolated")
	}
}

type browserListener struct {
	net.Listener
	port int
	stop chan struct{}
}

func (l *browserListener) Addr() net.Addr {
	return &net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: l.port}
}
func (l *browserListener) Close() error              { close(l.stop); return nil }
func (l *browserListener) Accept() (net.Conn, error) { <-l.stop; return nil, net.ErrClosed }

func TestWaylineBrowserLeases(t *testing.T) {
	node := browserTestNode(t, "east", "old")
	next := browserTestNode(t, "east", "new")
	p := &browserProvider{kind: P.HTTP, nodes: []C.Proxy{node}}
	old, oldProviders := tunnel.UpdateProxies(nil, map[string]P.ProxyProvider{"testing": p})
	defer tunnel.UpdateProxies(old, oldProviders)
	db := browserTestDB(t)
	ports := []int{18643, 18644, 39210, 39211, 39212, 39210, 39213, 39214}
	b := &browserManager{db: db, listen: func(network, address string) (net.Listener, error) {
		if network != "tcp4" || address != "127.0.0.1:0" {
			t.Fatal("not local")
		}
		if len(ports) == 0 {
			return nil, errors.New("listen failed")
		}
		l := &browserListener{port: ports[0], stop: make(chan struct{})}
		ports = ports[1:]
		return l, nil
	}}
	mux.Lock()
	defer mux.Unlock()
	defer b.shutdown()
	if !b.refresh() || len(ports) != 8 || len(b.leases) != 0 || b.timer != nil {
		t.Fatal("catalog opened a listener")
	}
	id := b.snapshot.nodes[0].ID
	global, smart, system := BrowserBinding{"global", id}, BrowserBinding{"smart", id}, BrowserBinding{"system", ""}
	b.region, _ = common.NewIPCIDR("192.0.2.0/24", "DIRECT")
	first := b.bind(global)
	second := b.bind(smart)
	third := b.bind(system)
	if !first.Ready || *first.Port != 39210 || !second.Ready || *second.Port != 39211 || !third.Ready || *third.Port != 39212 {
		t.Fatal("mode separation or reserved port")
	}
	started := b.leases[global]
	started.expires = time.Now().Add(time.Second)
	if got := b.bind(global); !got.Ready || *got.Port != 39210 || time.Until(started.expires) < time.Minute {
		t.Fatal("lease not renewed")
	}
	left, right := net.Pipe()
	defer right.Close()
	started.conns[left] = struct{}{}
	p.nodes = []C.Proxy{next}
	p.rev++
	if got := b.bind(global); got.Ready || got.Port != nil || !started.closed.Load() || len(b.leases) != 1 {
		t.Fatal("stale binding survived refresh")
	}
	if _, err := right.Write([]byte{1}); err == nil {
		t.Fatal("removed exit retained a live connection")
	}
	replacement := BrowserBinding{"global", b.snapshot.nodes[0].ID}
	if got := b.bind(replacement); !got.Ready || *got.Port != 39213 {
		t.Fatal("stale port reused by new identity")
	}
	b.sweep(time.Now().Add(browserLeaseTTL + time.Second))
	if len(b.leases) != 0 {
		t.Fatal("expired listener")
	}
	if got := b.bind(replacement); !got.Ready || *got.Port != 39214 {
		t.Fatal("rebind failed")
	}
	b.close(started)
	if len(b.leases) != 1 {
		t.Fatal("old accept error invalidated a fresh binding")
	}
	if got := b.bind(system); got.Ready || got.Port != nil {
		t.Fatal("failed listener advertised")
	}
	afterRestart := &browserManager{db: db}
	if !afterRestart.refresh() || afterRestart.snapshot.revision != b.snapshot.revision {
		t.Fatal("restart lost identity")
	}
	if claimed, err := claimBrowserPort(db, 39210, replacement); err != nil || claimed {
		t.Fatal("restart allowed mode or identity swap")
	}
}

func TestWaylineBrowserConcurrentRenewals(t *testing.T) {
	b := &browserManager{db: browserTestDB(t)}
	calls := 0
	b.listen = func(network, address string) (net.Listener, error) {
		calls++
		return &browserListener{port: 49210, stop: make(chan struct{})}, nil
	}
	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			mux.Lock()
			defer mux.Unlock()
			got := b.bind(BrowserBinding{Mode: "system"})
			if !got.Ready || *got.Port != 49210 {
				t.Error("failed simultaneous bind")
			}
		}()
	}
	wg.Wait()
	mux.Lock()
	defer mux.Unlock()
	defer b.shutdown()
	if calls != 1 || len(b.leases) != 1 {
		t.Fatal("concurrent binds opened redundant listeners")
	}
}

func TestWaylineBrowserFailsClosedOnCacheError(t *testing.T) {
	db := browserTestDB(t)
	if _, err := browserSecret(nil); err == nil {
		t.Fatal("nil db")
	}
	if err := db.Update(func(tx *bbolt.Tx) error {
		bucket, err := tx.CreateBucketIfNotExists(browserBucket)
		if err != nil {
			return err
		}
		return bucket.Put([]byte("secret"), []byte("truncated"))
	}); err != nil {
		t.Fatal(err)
	}
	b := &browserManager{db: db}
	if b.refresh() || b.bind(BrowserBinding{Mode: "system"}).Ready {
		t.Fatal("corrupt key accepted")
	}
}

func TestWaylinePoolReadOnlySnapshot(t *testing.T) {
	node := browserTestNode(t, "hidden", "never-return-this")
	p := &browserProvider{nodes: []C.Proxy{node}, kind: P.HTTP, rev: 1}
	providers := map[string]P.ProxyProvider{"test": p}
	snapshot := newSnapshot([]byte("test"), nil, providers)
	stats, ok := snapshot.poolStats(nil, providers)
	encoded, err := json.Marshal(stats)
	if !ok || err != nil || string(encoded) != `{"version":1,"capacity":300,"ready":0,"dialing":0,"hits":0,"misses":0,"nodes":[]}` {
		t.Fatalf("empty stats: %s, %v", encoded, err)
	}
	p.rev++
	if _, ok = snapshot.poolStats(nil, providers); ok {
		t.Fatal("stale provider accepted")
	}
}
