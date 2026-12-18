package executor

import (
	"sort"
	"strings"
	"unicode"
	"unicode/utf16"

	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/listener"
	"github.com/metacubex/mihomo/log"
	"github.com/metacubex/mihomo/rules/common"
	"github.com/metacubex/mihomo/tunnel"
)

type BrowserEntry struct {
	Name  string `json:"name"`
	Port  int    `json:"port"`
	Smart *int   `json:"smartPort"`
}
type BrowserCatalog struct {
	Version int            `json:"version"`
	Ready   bool           `json:"ready"`
	System  *int           `json:"systemPort"`
	Entries []BrowserEntry `json:"entries"`
}

func offline() BrowserCatalog { return BrowserCatalog{Version: 2, Entries: []BrowserEntry{}} }

var waylineDesired map[string]C.InboundListener
var waylineSmartReady bool

// Called with the executor lock held. The classifier is optional for fixed-only
// profiles and never falls back to the system policy for missing data.
func prepareBrowser(in map[string]C.InboundListener) {
	waylineDesired = in
	waylineSmartReady = false
	var region C.Rule
	for name := range in {
		if strings.HasPrefix(name, "wv:smart:") {
			geo, err := common.NewGEOIP("cn", "DIRECT", false, true)
			if err != nil {
				log.Warnln("Wayline smart region unavailable: %v", err)
			} else {
				region = geo
				waylineSmartReady = true
			}
			break
		}
	}
	tunnel.SetWaylineRegion(region)
}

func EntriesV2() BrowserCatalog {
	if !mux.TryLock() {
		return offline()
	}
	defer mux.Unlock()
	if tunnel.Status() != tunnel.Running {
		return offline()
	}
	return compileCatalog(listener.BoundWaylinePorts(waylineDesired), tunnel.Proxies(), waylineSmartReady)
}

func compileCatalog(ports map[string]int, exits map[string]C.Proxy, smartReady bool) BrowserCatalog {
	system := ports["wv:system"]
	if system == 0 {
		return offline()
	}
	result := BrowserCatalog{Version: 2, System: &system}
	seen := map[int]bool{}
	for name, p := range ports {
		if seen[p] || p < 1024 || p > 65535 || p == 18643 || p == 18644 {
			return offline()
		}
		seen[p] = true
		if name == "wv:system" {
			continue
		}
		if label, ok := strings.CutPrefix(name, "wv:smart:"); ok {
			if !smartReady || ports["wv:fixed:"+label] == 0 {
				return offline()
			}
			continue
		}
		label, ok := strings.CutPrefix(name, "wv:fixed:")
		if !ok || strings.TrimSpace(label) == "" || strings.IndexFunc(label, unicode.IsControl) >= 0 || len(utf16.Encode([]rune(label))) > 96 {
			return offline()
		}
		exit := exits[label]
		if exit == nil || exit.Type() < C.Shadowsocks || exit.Name() != label {
			return offline()
		}
		entry := BrowserEntry{Name: label, Port: p}
		if smart, ok := ports["wv:smart:"+label]; ok {
			entry.Smart = &smart
		}
		result.Entries = append(result.Entries, entry)
	}
	if len(result.Entries) == 0 || len(result.Entries) > 32 {
		return offline()
	}
	sort.Slice(result.Entries, func(i, j int) bool { return result.Entries[i].Port < result.Entries[j].Port })
	result.Ready = true
	return result
}
