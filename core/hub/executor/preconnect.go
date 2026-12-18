package executor

import (
	"crypto/rand"
	"runtime"

	"github.com/metacubex/mihomo/adapter/outbound"
	"github.com/metacubex/mihomo/adapter/outboundgroup"
	C "github.com/metacubex/mihomo/constant"
	P "github.com/metacubex/mihomo/constant/provider"
	"github.com/metacubex/mihomo/tunnel"
)

type PreconnectNodeStats struct {
	BrowserNode
	Ready   int    `json:"ready"`
	Dialing int    `json:"dialing"`
	Hits    uint64 `json:"hits"`
	Misses  uint64 `json:"misses"`
}

type PreconnectStats struct {
	Version  int                   `json:"version"`
	Capacity int                   `json:"capacity"`
	Ready    int                   `json:"ready"`
	Dialing  int                   `json:"dialing"`
	Hits     uint64                `json:"hits"`
	Misses   uint64                `json:"misses"`
	Nodes    []PreconnectNodeStats `json:"nodes"`
}

// Reuse catalog redaction without touching the browser DB, listener leases
// or persistent browser IDs. Only the executor lock may replace this cache.
var poolCatalog *browserSnapshot

func PoolStats() (PreconnectStats, bool) {
	if tunnel.Status() != tunnel.Running {
		return PreconnectStats{}, false
	}
	mux.Lock()
	defer mux.Unlock()
	if tunnel.Status() != tunnel.Running {
		return PreconnectStats{}, false
	}
	static, providers := tunnel.Proxies(), tunnel.Providers()
	if !poolCatalog.current(providers) {
		var key [32]byte
		if _, err := rand.Read(key[:]); err != nil {
			return PreconnectStats{}, false
		}
		poolCatalog = newSnapshot(key[:], static, providers)
	}
	return poolCatalog.poolStats(static, providers)
}

func (s *browserSnapshot) poolStats(static map[string]C.Proxy, providers map[string]P.ProxyProvider) (PreconnectStats, bool) {
	if s == nil {
		return PreconnectStats{}, false
	}
	var labels []BrowserNode
	var proxies []C.Proxy
	var nodes []*outbound.WarmNode
	seen := make(map[*outbound.WarmNode]bool)
	for _, label := range s.nodes {
		p := s.resolve(label.ID, static, providers)
		if p == nil {
			return PreconnectStats{}, false
		}
		v := outbound.PreconnectNode(p.Adapter())
		if v == nil || seen[v] {
			continue
		}
		seen[v] = true
		labels = append(labels, label)
		proxies = append(proxies, p)
		nodes = append(nodes, v)
	}
	capacity, rows := outbound.SnapshotPreconnect(nodes)
	runtime.KeepAlive(proxies)
	if !s.current(providers) {
		return PreconnectStats{}, false
	}
	result := PreconnectStats{Version: 1, Capacity: capacity, Nodes: []PreconnectNodeStats{}}
	for i, row := range rows {
		if row == (outbound.PreconnectStats{}) {
			continue
		}
		result.Nodes = append(result.Nodes, PreconnectNodeStats{
			BrowserNode: labels[i], Ready: row.Ready, Dialing: row.Dialing, Hits: row.Hits, Misses: row.Misses,
		})
		result.Ready += row.Ready
		result.Dialing += row.Dialing
		result.Hits += row.Hits
		result.Misses += row.Misses
	}
	return result, true
}

// PreconnectSelected is a local hint, never a selection command. Do not
// recursively unwrap nested groups, resolve a node by its global name or
// mark providers as touched. A stale pick is an idempotent no-op.
func PreconnectSelected(group, name string) {
	mux.Lock()
	defer mux.Unlock()
	if tunnel.Status() != tunnel.Running {
		return
	}
	if selected := selectedMember(tunnel.Proxies()[group], name); selected != nil {
		outbound.SelectPreconnect(selected.Adapter())
	}
}

func selectedMember(group C.Proxy, name string) C.Proxy {
	if group == nil || name == "" {
		return nil
	}
	member := outboundgroup.SelectedMember(group.Adapter(), name)
	if member == nil || outbound.PreconnectNode(member.Adapter()) == nil {
		return nil
	}
	return member
}
