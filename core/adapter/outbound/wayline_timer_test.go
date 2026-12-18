//go:build go1.25

package outbound

import (
	"context"
	"errors"
	"net"
	"os"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

// Run the production time.AfterFunc callbacks on the Go test clock. No
// networking or edits to the process clock are needed.
func withPoolClock(t *testing.T, run func(*testing.T)) {
	t.Helper()
	// go.mod targets Go 1.20 and defaults to the legacy timer channels.
	// Enable synchronous timers only for this test; synctest requires them.
	t.Setenv("GODEBUG", os.Getenv("GODEBUG")+",asynctimerchan=0")
	synctest.Test(t, run)
}

func stableSpares(t *testing.T, p *sparePool, ready, dialing int) {
	t.Helper()
	synctest.Wait()
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.ready) != ready || p.dialing != dialing {
		t.Fatalf("ready=%d dialing=%d, expected %d/%d", len(p.ready), p.dialing, ready, dialing)
	}
}

func TestWaylineTimerRollingActiveWindow(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		p := newSparePool(maxTotal)
		defer stopPools(t, p)
		var d testDials
		time.Sleep(keepAliveWindow)
		stableSpares(t, p, 0, 0)
		if d.calls.Load() != 0 {
			t.Fatal("unused exit started warming")
		}
		p.fill(d.dial)
		stableSpares(t, p, 20, 0)
		for sec := 1; sec <= 75; sec++ {
			time.Sleep(time.Second)
			stableSpares(t, p, 20, 0)
			want := 20 + wvMin(20, wvMax(0, sec-52))
			if int(d.calls.Load()) != want {
				t.Fatalf("colliding expiry at second %d: calls=%d", sec, d.calls.Load())
			}
		}
		time.Sleep(keepAliveWindow - hotLifetime - time.Second)
		stableSpares(t, p, 20, 0)
		time.Sleep(time.Second)
		stableSpares(t, p, 0, 0)
		calls := d.calls.Load()
		if d.closed.Load() != calls || len(spareBudget) != 0 {
			t.Fatal("idle retirement leaked connections")
		}
		time.Sleep(2 * keepAliveWindow)
		if d.calls.Load() != calls {
			t.Fatal("idle pool continued dialing")
		}
		p.fill(d.dial)
		stableSpares(t, p, 20, 0)
		p.close()
		time.Sleep(2 * keepAliveWindow)
		stableSpares(t, p, 0, 0)
		if d.calls.Load() != calls+20 || d.closed.Load() != d.calls.Load() {
			t.Fatal("closed timer reopened or leaked")
		}
	})
}

func TestWaylineTimerSlowRotationAndExtendedWindow(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		p := newSparePool(maxTotal)
		defer stopPools(t, p)
		var d testDials
		dial := func(ctx context.Context) (net.Conn, error) {
			if d.calls.Load() >= 20 {
				select {
				case <-time.After(2500 * time.Millisecond):
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			return d.dial(ctx)
		}
		p.fill(dial)
		stableSpares(t, p, 20, 0)
		time.Sleep(55 * time.Second)
		for sec := 56; sec <= 79; sec++ {
			time.Sleep(time.Second)
			synctest.Wait()
			p.mu.Lock()
			n, m := len(p.ready), p.dialing
			p.mu.Unlock()
			if n != 20 || m > 4 {
				t.Fatalf("rotation emptied the pool at %d: %d/%d", sec, n, m)
			}
		}
		p.fill(dial)
		time.Sleep(keepAliveWindow - 79*time.Second)
		synctest.Wait()
		p.mu.Lock()
		if len(p.ready)+p.dialing != 20 {
			t.Error("old idle deadline erased a new use")
		}
		p.mu.Unlock()
		time.Sleep(79 * time.Second)
		stableSpares(t, p, 0, 0)
		if len(spareBudget) != 0 {
			t.Fatal("idle deadline retained pending dials")
		}
	})
}

func TestWaylineTimerBorrowedBaselineRestored(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		a, b := newSparePool(maxTotal), newSparePool(maxTotal)
		defer stopPools(t, a, b)
		var da, db testDials
		a.fill(da.dial)
		stableSpares(t, a, 20, 0)
		time.Sleep(3 * time.Second)
		for i := 0; i < 300; i++ {
			b.fill(db.dial)
		}
		stableSpares(t, b, 299, 0)
		stableSpares(t, a, 1, 0)
		if len(spareBudget) != 300 || da.calls.Load() != 20 || da.closed.Load() != 19 {
			t.Fatal("unexpected transfer churn")
		}
		time.Sleep(24 * time.Second)
		stableSpares(t, b, 299, 0)
		if da.calls.Load() != 20 {
			t.Fatal("maintenance attempted to reclaim a busy peer's slots")
		}
		time.Sleep(time.Second)
		stableSpares(t, b, 20, 0)
		stableSpares(t, a, 20, 0)
		if da.calls.Load() != 39 || db.calls.Load() != 299 || len(spareBudget) != 40 {
			t.Fatal("expired burst did not restore the baseline")
		}
	})
}

func TestWaylineTimerBackoffAndRecovery(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		p := newSparePool(maxTotal)
		defer stopPools(t, p)
		var d testDials
		var calls atomic.Int32
		dial := func(ctx context.Context) (net.Conn, error) {
			if n := calls.Add(1); n == 21 || n == 22 {
				return nil, errors.New("simulated dial failure")
			}
			return d.dial(ctx)
		}
		p.fill(dial)
		stableSpares(t, p, 20, 0)
		time.Sleep(56 * time.Second)
		stableSpares(t, p, 19, 0)
		p.fill(dial)
		time.Sleep(900 * time.Millisecond)
		stableSpares(t, p, 19, 0)
		if calls.Load() != 22 {
			t.Fatal("backoff ignored")
		}
		time.Sleep(3 * time.Second)
		stableSpares(t, p, 16, 0)
		if calls.Load() != 22 {
			t.Fatal("timer restarted a failed wave")
		}
		p.fill(dial)
		stableSpares(t, p, 20, 0)
		if calls.Load() != 26 {
			t.Fatal("fresh success did not recover after backoff")
		}
	})
}

func TestWaylineTimerFullBudgetFallsBackToExpiry(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		var d testDials
		pools := make([]*sparePool, 15)
		defer stopPools(t, pools...)
		for i := range pools {
			pools[i] = newSparePool(maxTotal)
			pools[i].fill(d.dial)
		}
		time.Sleep(55 * time.Second)
		synctest.Wait()
		if len(spareBudget) != 300 || d.calls.Load() != 300 || d.closed.Load() != 0 {
			t.Fatal("advance refresh stole a peer's slot")
		}
		for sec := 56; sec <= 76; sec++ {
			time.Sleep(time.Second)
			synctest.Wait()
			for _, p := range pools {
				stableSpares(t, p, 20, 0)
			}
			if len(spareBudget) != 300 {
				t.Fatal("full budget did not recover", sec, len(spareBudget))
			}
		}
	})
}

func TestWaylineTimerLateRefresh(t *testing.T) {
	for _, fail := range []bool{false, true} {
		withPoolClock(t, func(t *testing.T) {
			p := newSparePool(1)
			defer stopPools(t, p)
			var d testDials
			var calls atomic.Int32
			p.fill(func(ctx context.Context) (net.Conn, error) {
				if calls.Add(1) == 2 {
					time.Sleep(4 * time.Second)
					if fail {
						return nil, errors.New("late failure")
					}
				}
				return d.dial(ctx)
			})
			time.Sleep(72 * time.Second)
			stableSpares(t, p, 1, 1)
			if len(spareBudget) != 2 {
				t.Fatal("in-flight replacement was not charged")
			}
			time.Sleep(3 * time.Second)
			stableSpares(t, p, 0, 1)
			if d.closed.Load() != 1 || len(spareBudget) != 1 {
				t.Fatal("old connection exceeded hard expiry")
			}
			time.Sleep(time.Second)
			stableSpares(t, p, 1, 0)
			want := int32(2)
			if fail {
				want++
			}
			if calls.Load() != want || len(spareBudget) != 1 {
				t.Fatal("missing or duplicated fallback refill")
			}
		})
	}
}

func TestWaylineTimerCloseDuringRefresh(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		p := newSparePool(maxTotal)
		defer stopPools(t, p)
		var d testDials
		p.fill(func(ctx context.Context) (net.Conn, error) {
			if d.calls.Load() >= 20 {
				<-ctx.Done()
			}
			// Simulate a transport that completes concurrently with cancellation.
			return d.dial(ctx)
		})
		time.Sleep(55 * time.Second)
		stableSpares(t, p, 20, 3)
		p.close()
		stableSpares(t, p, 0, 0)
		if len(spareBudget) != 0 || d.closed.Load() != 23 || d.calls.Load() != 23 {
			t.Fatal("late completion leaked a socket or reservation")
		}
		time.Sleep(keepAliveWindow)
		stableSpares(t, p, 0, 0)
	})
}

func TestWaylineTimerBurstOverlapsRotation(t *testing.T) {
	withPoolClock(t, func(t *testing.T) {
		p := newSparePool(maxTotal)
		defer stopPools(t, p)
		var d testDials
		dial := func(ctx context.Context) (net.Conn, error) {
			if d.calls.Load() >= 300 {
				time.Sleep(2 * time.Second)
			}
			return d.dial(ctx)
		}
		p.fill(dial)
		time.Sleep(52 * time.Second)
		for i := 0; i < 300; i++ {
			p.fill(dial)
		}
		stableSpares(t, p, 300, 0)
		time.Sleep(25 * time.Second)
		synctest.Wait()
		p.mu.Lock()
		if len(p.ready) != 20 || p.dialing > 4 {
			t.Error("overlapping burst left an empty baseline", len(p.ready), p.dialing)
		}
		p.mu.Unlock()
	})
}
