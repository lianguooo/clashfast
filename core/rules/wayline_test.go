package rules_test

import (
	C "github.com/metacubex/mihomo/constant"
	R "github.com/metacubex/mihomo/rules"
	RC "github.com/metacubex/mihomo/rules/common"
	"testing"
)

func TestWaylineProcessPaths(t0 *testing.T) {
	for _, t := range []struct{ pattern, good, bad string }{
		{`(?-i)\A/Applications/ACME\x20\x28A\x2cB\x29\x2eapp/`, "/Applications/ACME (A,B).app/Contents/MacOS/Helper", "/Applications/ACME (A,B).app2/Contents/MacOS/Helper"},
		{`\AC\x3a\x5cProgram\x20Files\x5cTest\x2eexe\z`, `c:\program files\test.EXE`, `c:\program files\test.exe.sh`},
	} {
		raw := "AND,((IN-TYPE,TUN),(PROCESS-PATH-REGEX," + t.pattern + ")),REJECT"
		tp, payload, target, params := RC.ParseRulePayload(raw, true)
		r, err := R.ParseRule(tp, payload, target, params, nil)
		if err != nil {
			t0.Fatal(err)
		}
		for _, test := range []struct {
			n    string
			typ  C.Type
			want bool
		}{
			{t.good, C.TUN, true}, {t.bad, C.TUN, false}, {"", C.TUN, false}, {t.good, C.SOCKS5, false},
		} {
			got, _ := r.Match(&C.Metadata{Type: test.typ, ProcessPath: test.n}, C.RuleMatchHelper{})
			if got != test.want {
				t0.Fatalf("unexpected match %v for %q: %s", got, test.n, raw)
			}
		}

	}
}
