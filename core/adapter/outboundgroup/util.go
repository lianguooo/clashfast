package outboundgroup

import (
	"context"

	"github.com/metacubex/mihomo/common/utils"
	C "github.com/metacubex/mihomo/constant"
	P "github.com/metacubex/mihomo/constant/provider"
)

type ProxyGroup interface {
	C.ProxyAdapter

	Providers() []P.ProxyProvider
	Proxies() []C.Proxy
	Now() string
	Touch()

	Hidden() bool
	Icon() string

	URLTest(ctx context.Context, url string, expectedStatus utils.IntRanges[uint16]) (mp map[string]uint16, err error)
}

var _ ProxyGroup = (*Fallback)(nil)
var _ ProxyGroup = (*LoadBalance)(nil)
var _ ProxyGroup = (*URLTest)(nil)
var _ ProxyGroup = (*Selector)(nil)

type SelectAble interface {
	Set(string) error
	ForceSet(name string)
}

var _ SelectAble = (*Fallback)(nil)
var _ SelectAble = (*URLTest)(nil)
var _ SelectAble = (*Selector)(nil)

// SelectedMember reads a confirmed choice without running an automatic group
// decision. Unwrap could reset a failing fallback, touch a provider or return
// an unrelated default if the selected node disappeared during a refresh.
func SelectedMember(a C.ProxyAdapter, name string) C.Proxy {
	var group *GroupBase
	var selected func() string
	var testURL string
	switch g := a.(type) {
	case *Selector:
		group, selected = g.GroupBase, g.selected.Load
	case *Fallback:
		group, selected, testURL = g.GroupBase, g.selected.Load, g.testUrl
	case *URLTest:
		group, selected, testURL = g.GroupBase, g.selected.Load, g.testUrl
	default:
		return nil
	}
	if name == "" || selected() != name {
		return nil
	}
	for _, member := range group.GetProxies(false) {
		if member.Name() == name {
			if (testURL != "" && !member.AliveForTestUrl(testURL)) || selected() != name {
				return nil
			}
			return member
		}
	}
	return nil
}
