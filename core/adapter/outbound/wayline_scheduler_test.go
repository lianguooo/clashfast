package outbound

import (
	"context"
	"errors"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// until 在有界超时内轮询等待异步条件达成。
func until(t *testing.T, ok func() bool) {
	t.Helper()
	stop := time.Now().Add(time.Second * 3)
	for !ok() {
		if time.Now().After(stop) {
			t.Fatal("condition not met")
		}
		time.Sleep(time.Millisecond)
	}
}

// A controlled test socket never opens a listener or dials a network.
type testSpare struct {
	net.Conn
	closed *atomic.Int32
}

func (s *testSpare) Close() error { s.closed.Add(1); return nil }

type testDials struct {
	calls  atomic.Int32
	closed atomic.Int32
}

func (d *testDials) dial(context.Context) (net.Conn, error) {
	d.calls.Add(1)
	return &testSpare{closed: &d.closed}, nil
}

func waitSize(t *testing.T, p *sparePool, n int) {
	t.Helper()
	until(t, func() bool {
		p.mu.Lock()
		defer p.mu.Unlock()
		return len(p.ready) == n && p.dialing == 0
	})
}

func stopPools(t *testing.T, pools ...*sparePool) {
	t.Helper()
	for _, p := range pools {
		p.close()
	}
	until(t, func() bool {
		spareQueue.mu.Lock()
		defer spareQueue.mu.Unlock()
		return len(spareBudget) == 0 && len(spareQueue.owners) == 0 && spareQueue.waiters.Len() == 0 && !spareQueue.running
	})
}

func TestWaylineFirstUseAndGlobalLimit(t *testing.T) {
	p := newSparePool(maxTotal)
	next := newSparePool(maxTotal)
	defer stopPools(t, p, next)
	var d testDials
	p.fill(d.dial)
	waitSize(t, p, 20)
	if d.calls.Load() != 20 {
		t.Fatal("one business success did not fill exactly twenty")
	}
	for i := 0; i < 400; i++ {
		p.fill(d.dial)
	}
	waitSize(t, p, 300)
	if len(spareBudget) != 300 || d.calls.Load() != 300 {
		t.Fatal("single pool not able to use whole budget")
	}
	next.fill(d.dial)
	waitSize(t, next, 20)
	waitSize(t, p, 280)
	if len(spareBudget) != 300 || d.closed.Load() != 20 || d.calls.Load() != 320 {
		t.Fatal("incorrect transfer under pressure", len(spareBudget), d.closed.Load(), d.calls.Load())
	}
	stopPools(t, p, next)
	if d.calls.Load() != d.closed.Load() {
		t.Fatal("connections leaked or double-closed")
	}
}

func TestWaylinePreferColdExcess(t *testing.T) {
	cold, hot, entrant := newSparePool(maxTotal), newSparePool(maxTotal), newSparePool(maxTotal)
	defer stopPools(t, cold, hot, entrant)
	var c, h, e testDials
	for i := 0; i < 150; i++ {
		cold.fill(c.dial)
		hot.fill(h.dial)
	}
	waitSize(t, cold, 150)
	waitSize(t, hot, 150)
	cold.mu.Lock()
	cold.lastUse = time.Now().Add(-3 * time.Second)
	cold.recent = []time.Time{cold.lastUse}
	cold.mu.Unlock()
	entrant.fill(e.dial)
	waitSize(t, entrant, 20)
	waitSize(t, cold, 130)
	waitSize(t, hot, 150)
	if c.closed.Load() != 20 || h.closed.Load() != 0 || len(spareBudget) != 300 {
		t.Fatal("did not prefer idle surplus")
	}
}

func TestWaylineBudgetIncludesPendingAndCancellation(t *testing.T) {
	pools := make([]*sparePool, 76)
	for i := range pools {
		pools[i] = newSparePool(maxTotal)
	}
	defer stopPools(t, pools...)
	var active, started atomic.Int32
	block := func(ctx context.Context) (net.Conn, error) {
		started.Add(1)
		if active.Add(1) > 300 {
			t.Error("pending dial cap exceeded")
		}
		defer active.Add(-1)
		<-ctx.Done()
		return nil, ctx.Err()
	}
	for _, p := range pools[:75] {
		p.fill(block)
	}
	until(t, func() bool { return active.Load() == 300 })
	last := pools[75]
	last.fill(block)
	until(t, func() bool {
		last.mu.Lock()
		defer last.mu.Unlock()
		return last.queued != nil && !last.running
	})
	if len(spareBudget) != 300 || started.Load() != 300 || last.take() != nil {
		t.Fatal("queued work disturbed foreground")
	}
	pools[0].close()
	until(t, func() bool { return started.Load() == 304 })
	last.mu.Lock()
	if last.dialing != 4 || len(spareBudget) != 300 {
		t.Error("release did not wake waiting exit")
	}
	last.mu.Unlock()
	stopPools(t, pools...)
	if active.Load() != 0 {
		t.Fatal("cancel leaked active dials")
	}
}

func TestWaylineOneSlotPeersDoNotEvictEachOther(t *testing.T) {
	pools := make([]*sparePool, 301)
	var d testDials
	for i := range pools {
		pools[i] = newSparePool(1)
	}
	defer stopPools(t, pools...)
	for _, p := range pools[:300] {
		p.fill(d.dial)
	}
	until(t, func() bool {
		spareQueue.mu.Lock()
		defer spareQueue.mu.Unlock()
		return len(spareQueue.owners) == 300
	})
	last := pools[300]
	last.fill(d.dial)
	until(t, func() bool {
		last.mu.Lock()
		defer last.mu.Unlock()
		return last.queued != nil && !last.running
	})
	if d.calls.Load() != 300 || d.closed.Load() != 0 {
		t.Fatal("equally active peers churned")
	}
	old := pools[0]
	old.mu.Lock()
	old.lastUse = time.Now().Add(-3 * time.Second)
	old.recent = []time.Time{old.lastUse}
	old.mu.Unlock()
	last.fill(d.dial)
	waitSize(t, last, 1)
	waitSize(t, old, 0)
	if d.calls.Load() != 301 || d.closed.Load() != 1 {
		t.Fatal("idle exit did not yield one slot")
	}
}

func TestWaylineAsyncFailureStopsChain(t *testing.T) {
	p := newSparePool(maxTotal)
	defer stopPools(t, p)
	var calls atomic.Int32
	var d testDials
	start := make(chan struct{})
	dial := func(ctx context.Context) (net.Conn, error) {
		if calls.Add(1) == 1 {
			return nil, errors.New("simulated failure")
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-start:
			return d.dial(ctx)
		}
	}
	p.fill(dial)
	until(t, func() bool {
		p.mu.Lock()
		defer p.mu.Unlock()
		return p.failures == 1 && calls.Load() == 4
	})
	close(start)
	waitSize(t, p, 3)
	for i := 0; i < 50; i++ {
		p.fill(dial)
	}
	p.mu.Lock()
	if p.queued != nil || !p.holdUntil.After(time.Now()) || calls.Load() != 4 {
		t.Error("late successes overrode backoff")
	}
	p.holdUntil = time.Now().Add(-time.Second)
	p.mu.Unlock()
	p.fill(dial)
	waitSize(t, p, 52)
}

func TestWaylineBurstExpiresBackToTwenty(t *testing.T) {
	p := newSparePool(maxTotal)
	defer stopPools(t, p)
	var d testDials
	for i := 0; i < 27; i++ {
		p.fill(d.dial)
	}
	waitSize(t, p, 27)
	p.mu.Lock()
	items := append([]*spare(nil), p.ready...)
	p.lastUse = time.Now().Add(-spareLifetime)
	p.recent = []time.Time{p.lastUse}
	p.mu.Unlock()
	for _, s := range items {
		if !s.retained {
			p.expire(s)
		}
	}
	waitSize(t, p, 20)
	if d.calls.Load() != 27 {
		t.Fatal("ordinary expiry recreated a burst")
	}
	p.expire(items[0])
	waitSize(t, p, 20)
	if d.calls.Load() != 28 {
		t.Fatal("retained baseline did not renew")
	}
}

func TestWaylineConcurrentChurn(t *testing.T) {
	pools := make([]*sparePool, 36)
	for i := range pools {
		pools[i] = newSparePool(maxTotal)
	}
	defer stopPools(t, pools...)
	var d testDials
	var wg sync.WaitGroup
	for _, p := range pools {
		for worker := 0; worker < 2; worker++ {
			wg.Add(1)
			go func(p *sparePool) {
				defer wg.Done()
				for i := 0; i < 65; i++ {
					p.fill(d.dial)
					p.mu.Lock()
					if p.dialing > 4 || len(spareBudget) > 300 {
						t.Error("over budget")
					}
					var victim *spare
					if i%3 == 0 && len(p.ready) > 2 {
						victim = p.ready[len(p.ready)-1]
					}
					p.mu.Unlock()
					if victim != nil {
						p.expire(victim)
					}
				}
				p.close()
			}(p)
		}
	}
	wg.Wait()
	stopPools(t, pools...)
	until(t, func() bool { return d.calls.Load() == d.closed.Load() })
}

func TestWaylineEqualHotExitsShareBudgetWithoutOscillation(t *testing.T) {
	a, b := newSparePool(maxTotal), newSparePool(maxTotal)
	defer stopPools(t, a, b)
	var d testDials
	for i := 0; i < 300; i++ {
		a.fill(d.dial)
	}
	waitSize(t, a, 300)
	for i := 0; i < 300; i++ {
		b.fill(d.dial)
	}
	waitSize(t, b, 150)
	waitSize(t, a, 150)
	for i := 0; i < 50; i++ {
		a.fill(d.dial)
		b.fill(d.dial)
	}
	until(t, func() bool {
		a.mu.Lock()
		defer a.mu.Unlock()
		return !a.running && a.dialing+b.dialing == 0
	})
	if d.closed.Load() != 150 || d.calls.Load() != 450 || len(spareBudget) != 300 {
		t.Fatal("equal shares churned", d.calls.Load(), d.closed.Load())
	}
}

func TestWaylineSnapshotPreconnect(t *testing.T) {
	first, second, unused, retired := &WarmNode{}, &WarmNode{}, &WarmNode{}, &WarmNode{}
	a, b, c := newSparePool(maxTotal), newSparePool(maxTotal), newSparePool(maxTotal)
	defer stopPools(t, a, b, c)
	first.warm.Store(a)
	second.warm.Store(b)
	retired.warm.Store(c)
	c.hits.Add(7)
	c.close()
	a.misses.Add(3)
	b.hits.Add(9)
	b.misses.Add(1)
	var d testDials
	a.fill(d.dial)
	waitSize(t, a, 20)
	b.fill(func(ctx context.Context) (net.Conn, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	})
	until(t, func() bool {
		b.mu.Lock()
		defer b.mu.Unlock()
		return b.dialing == 4
	})
	before := len(spareBudget)
	capacity, rows := SnapshotPreconnect([]*WarmNode{nil, second, unused, first, retired})
	if capacity != 300 || len(rows) != 5 || rows[1] != (PreconnectStats{Dialing: 4, Hits: 9, Misses: 1}) || rows[3] != (PreconnectStats{Ready: 20, Misses: 3}) {
		t.Fatal("invalid preconnect snapshot", capacity, rows)
	}
	for _, i := range []int{0, 2, 4} {
		if rows[i] != (PreconnectStats{}) {
			t.Fatal("unexpected inactive pool", i, rows[i])
		}
	}
	if unused.warm.Load() != nil || len(spareBudget) != before || d.calls.Load() != 20 {
		t.Fatal("snapshot started a pool or changed the budget")
	}
	if capacity, empty := SnapshotPreconnect(nil); capacity != 300 || len(empty) != 0 {
		t.Fatal("invalid empty snapshot")
	}
	first.retireWarmPool()
	if _, retiredRows := SnapshotPreconnect([]*WarmNode{first}); retiredRows[0] != (PreconnectStats{}) {
		t.Fatal("retired pool still visible")
	}
}

func TestWaylineSnapshotDuringTransfer(t *testing.T) {
	first, second := &WarmNode{}, &WarmNode{}
	a, b := newSparePool(maxTotal), newSparePool(maxTotal)
	defer stopPools(t, a, b)
	first.warm.Store(a)
	second.warm.Store(b)
	var d testDials
	for i := 0; i < 300; i++ {
		a.fill(d.dial)
	}
	waitSize(t, a, 300)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 300; i++ {
			b.hits.Add(1)
			b.fill(d.dial)
		}
	}()
	for i := 0; i < 1000; i++ {
		capacity, rows := SnapshotPreconnect([]*WarmNode{first, second})
		if rows[0].Ready+rows[0].Dialing+rows[1].Ready+rows[1].Dialing != capacity || rows[1].Dialing > 4 {
			t.Fatal("partial transfer exposed", rows)
		}
	}
	wg.Wait()
	waitSize(t, b, 150)
	_, rows := SnapshotPreconnect([]*WarmNode{first, second})
	if rows[0].Ready != 150 || rows[1].Hits != 300 {
		t.Fatal("stale counters", rows)
	}
}
