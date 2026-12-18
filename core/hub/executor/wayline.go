package executor

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	C "github.com/metacubex/mihomo/constant"
	P "github.com/metacubex/mihomo/constant/provider"
	"github.com/metacubex/mihomo/tunnel"
)

const browserPageSize = 128

type BrowserNode struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Source string `json:"source"`
}

type BrowserCatalog struct {
	Version  int           `json:"version"`
	Ready    bool          `json:"ready"`
	Revision string        `json:"revision"`
	More     bool          `json:"more"`
	Nodes    []BrowserNode `json:"nodes"`
}

// Snapshots contain no copies of credentials or long-lived references to old
// provider adapters. The executor lock protects the static map and each
// provider publishes an immutable slice and a monotonically increasing version.
type nodeRef struct {
	source string
	index  int // -1 for the static map
}

type browserSnapshot struct {
	nodes    []BrowserNode
	refs     map[string]nodeRef
	versions map[string]uint32
	revision string
}

func (s *browserSnapshot) current(providers map[string]P.ProxyProvider) bool {
	if s == nil {
		return false
	}
	for name, v := range s.versions {
		if p := providers[name]; p == nil || p.Version() != v {
			return false
		}
	}
	return true
}

func (s *browserSnapshot) resolve(id string, static map[string]C.Proxy, providers map[string]P.ProxyProvider) C.Proxy {
	ref, ok := s.refs[id]
	if !ok {
		return nil
	}
	if ref.index == -1 {
		return static[ref.source]
	}
	p := providers[ref.source]
	if p == nil {
		return nil
	}
	nodes := p.Proxies()
	if p.Version() != s.versions[ref.source] || ref.index >= len(nodes) {
		return nil
	}
	return nodes[ref.index]
}

func (s *browserSnapshot) page(page uint32) BrowserCatalog {
	result := BrowserCatalog{Version: 3, Nodes: []BrowserNode{}}
	if s == nil {
		return result
	}
	result.Ready, result.Revision = true, s.revision
	start := uint64(page) * browserPageSize
	if start >= uint64(len(s.nodes)) {
		return result
	}
	end := start + browserPageSize
	if end > uint64(len(s.nodes)) {
		end = uint64(len(s.nodes))
	}
	result.More = end < uint64(len(s.nodes))
	result.Nodes = s.nodes[start:end]
	return result
}

func safeLabel(name, server, fallback string, limit int) string {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > limit || !utf8.ValidString(name) ||
		strings.IndexFunc(name, unicode.IsControl) >= 0 || strings.Contains(name, "://") ||
		strings.Contains(name, "@") || (server != "" && strings.Contains(strings.ToLower(name), strings.ToLower(server))) {
		return fallback
	}
	return name
}

func newSnapshot(key []byte, static map[string]C.Proxy, providers map[string]P.ProxyProvider) *browserSnapshot {
	s := &browserSnapshot{refs: make(map[string]nodeRef), versions: make(map[string]uint32)}
	add := func(p C.Proxy, ref nodeRef, sourceFallback string) {
		pd, ok := p.(interface{ BrowserIdentity() ([32]byte, bool, bool) })
		if !ok || p.Type() < C.Shadowsocks {
			return
		}
		digest, hideName, hideSource := pd.BrowserIdentity()
		if digest == [32]byte{} {
			return
		}
		// Keep IDs stable over reorder/reload but distinct for identical names
		// on different providers, or any change in transport or credentials.
		mac := hmac.New(sha256.New, key)
		_ = json.NewEncoder(mac).Encode([]any{"clashfastplugin/v3", ref.index == -1, ref.source, p.Name(), digest})
		id := hex.EncodeToString(mac.Sum(nil))
		if _, dup := s.refs[id]; dup {
			return
		}
		server, _, _ := net.SplitHostPort(p.Addr())
		name := "节点 " + id[:10]
		if !hideName {
			name = safeLabel(p.Name(), server, name, 512)
		}
		source := "当前配置"
		if ref.index != -1 {
			source = sourceFallback
			if !hideSource {
				source = safeLabel(ref.source, server, sourceFallback, 128)
			}
		}
		s.refs[id] = ref
		s.nodes = append(s.nodes, BrowserNode{ID: id, Name: name, Source: source})
	}
	for name, p := range static {
		add(p, nodeRef{name, -1}, "")
	}
	for name, provider := range providers {
		if provider.VehicleType() == P.Compatible {
			continue
		}
		s.versions[name] = provider.Version()
		tag := hmac.New(sha256.New, key)
		_, _ = tag.Write([]byte("source/" + name))
		fallback := "订阅 " + hex.EncodeToString(tag.Sum(nil)[:4])
		for i, p := range provider.Proxies() {
			add(p, nodeRef{name, i}, fallback)
		}
	}
	if !s.current(providers) {
		return nil // a provider was replaced while enumerating this snapshot
	}
	sort.Slice(s.nodes, func(i, j int) bool {
		a, b := s.nodes[i], s.nodes[j]
		if a.Source != b.Source {
			return a.Source < b.Source
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ID < b.ID
	})
	hash := sha256.New()
	_ = json.NewEncoder(hash).Encode(s.nodes)
	s.revision = hex.EncodeToString(hash.Sum(nil))
	return s
}

func BrowserNodes(page uint32) BrowserCatalog {
	if tunnel.Status() != tunnel.Running {
		return (*browserSnapshot)(nil).page(page)
	}
	mux.Lock()
	defer mux.Unlock()
	if !browser.refresh() {
		return (*browserSnapshot)(nil).page(page)
	}
	return browser.snapshot.page(page)
}
