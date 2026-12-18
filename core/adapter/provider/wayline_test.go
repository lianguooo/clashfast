package provider

import (
	"testing"

	C "github.com/metacubex/mihomo/constant"
)

type trialAdapter struct {
	C.ProxyAdapter
	retired bool
}

func (a *trialAdapter) RetireWarmPool() { a.retired = true }

type trialProxy struct {
	C.Proxy
	a *trialAdapter
}

func (p *trialProxy) Adapter() C.ProxyAdapter { return p.a }

func TestWaylineProviderRetirement(t *testing.T) {
	before, after := &trialProxy{a: &trialAdapter{}}, &trialProxy{a: &trialAdapter{}}
	bp := baseProvider{healthCheck: NewHealthCheck(nil, "", 0, 0, true, nil)}
	defer bp.Close()
	bp.setProxies([]C.Proxy{before})
	bp.setProxies([]C.Proxy{after})
	if !before.a.retired || after.a.retired {
		t.Fatal("refresh retired the wrong exit")
	}
	bp.RetireWarmPools()
	bp.setProxies([]C.Proxy{before})
	if !after.a.retired || bp.Proxies()[0] != after {
		t.Fatal("late refresh reactivated a retired provider")
	}
}
