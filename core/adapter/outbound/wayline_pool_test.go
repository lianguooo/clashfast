//go:build darwin || linux

// Derived from Wayline, Mozilla Public License 2.0.
// Wayline pool tests use Unix socket pairs, never a network listener.
package outbound

import (
	"context"
	"errors"

	"net"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

// pair 创建一对本地 Unix 域套接字，用于在无网络监听的条件下测试连接池生命周期与存活探活。
func pair(t *testing.T) (net.Conn, net.Conn) {
	t.Helper()
	fds, e := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if e != nil {
		t.Fatal(e)
	}
	from := func(fd int) net.Conn {
		f := os.NewFile(uintptr(fd), "spare")
		c, err := net.FileConn(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		return c
	}
	return from(fds[0]), from(fds[1])
}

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

// TestWaylineCapacityAndCancellation 验证并发拨号上限与关闭后不再补建。
func TestWaylineCapacityAndCancellation(t *testing.T) {
	p := newSparePool(1000)
	if newSparePool(0) != nil {
		t.Fatal("disabled")
	}
	var calls atomic.Int32
	dial := func(ctx context.Context) (net.Conn, error) { calls.Add(1); <-ctx.Done(); return nil, ctx.Err() }
	var group sync.WaitGroup
	for i := 0; i < 40; i++ {
		group.Add(1)
		go func() { defer group.Done(); p.fill(dial) }()
	}
	group.Wait()
	until(t, func() bool { return calls.Load() >= 4 })
	if p.take() != nil || calls.Load() != 4 {
		t.Fatal("capacity")
	}
	p.close()
	until(t, func() bool { p.mu.Lock(); defer p.mu.Unlock(); return p.dialing == 0 })
	p.fill(dial)
	p.close()
	if calls.Load() != 4 {
		t.Fatal("post-close dial")
	}
}

// TestWaylineBackoff 验证拨号失败后触发指数退避，杜绝重试风暴。
func TestWaylineBackoff(t *testing.T) {
	p := newSparePool(1)
	defer p.close()
	var calls atomic.Int32
	dial := func(context.Context) (net.Conn, error) { calls.Add(1); return nil, errors.New("simulated") }
	p.fill(dial)
	until(t, func() bool { p.mu.Lock(); defer p.mu.Unlock(); return p.failures == 1 })
	for i := 0; i < 50; i++ {
		p.fill(dial)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if calls.Load() != 1 || p.dialing != 0 {
		t.Fatal("unbounded retries")
	}
}

// TestWaylineDiscardStaleAndClosed 验证过期连接与对端已关闭半开连接会被丢弃，且探活不消费字节。
func TestWaylineDiscardStaleAndClosed(t *testing.T) {
	p := newSparePool(4)
	defer p.close()
	for i := 0; i < 3; i++ {
		a, b := pair(t)
		s := &spare{conn: a, born: time.Now(), timer: time.AfterFunc(time.Hour, func() {})}
		if i == 0 {
			s.born = s.born.Add(-spareLifetime)
		}
		if i == 1 {
			b.Close()
		}
		if i == 2 {
			b.Write([]byte{0x17})
		}
		p.ready = append(p.ready, s)
	}
	c := p.take()
	if c == nil || p.take() != nil {
		t.Fatal("stale or reused socket")
	}
	var b [1]byte
	c.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := c.Read(b[:]); err != nil || b[0] != 0x17 {
		t.Fatal("consumed bytes")
	}
}

// TestWaylineKeepAliveRenewAndIdleStop 验证活跃保活窗口内自动续建 1 条常备连接，超过窗口后停止续建。
func TestWaylineKeepAliveRenewAndIdleStop(t *testing.T) {
	p := newSparePool(1)
	defer p.close()
	conns := make(chan net.Conn, 3)
	a1, b1 := pair(t)
	a2, b2 := pair(t)
	conns <- a1
	conns <- a2
	var calls atomic.Int32
	p.fill(func(ctx context.Context) (net.Conn, error) {
		calls.Add(1)
		return <-conns, nil
	})
	until(t, func() bool { p.mu.Lock(); defer p.mu.Unlock(); return len(p.ready) == 1 })
	p.mu.Lock()
	s1 := p.ready[0]
	p.mu.Unlock()
	if !s1.retained {
		t.Fatal("expected single active spare to be retained")
	}
	s1.timer.Stop()
	// 1. 仍在活跃保活窗口内到期：应关闭旧连接并自动续建 1 条新常备连接
	p.expire(s1)
	until(t, func() bool { p.mu.Lock(); defer p.mu.Unlock(); return len(p.ready) == 1 && calls.Load() == 2 })
	if socketUsable(b1) {
		t.Fatal("expired spare not closed")
	}
	// 2. 模拟超过 keepAliveWindow 长时间空闲：到期后不得再续建
	p.mu.Lock()
	s2 := p.ready[0]
	p.lastUse = time.Now().Add(-keepAliveWindow - time.Second)
	p.mu.Unlock()
	s2.timer.Stop()
	p.expire(s2)
	if p.take() != nil || socketUsable(b2) || calls.Load() != 2 {
		t.Fatal("idle pool renewed after keepAliveWindow")
	}
}

// TestWaylineAdaptiveExits 验证多出口独立自适应扩缩容策略。
func TestWaylineAdaptiveExits(t *testing.T) {
	a, b := newSparePool(4), newSparePool(4)
	defer a.close()
	defer b.close()
	now := time.Now()
	if a.target(now) != 2 || a.target(now.Add(time.Millisecond)) != 4 || b.target(now) != 2 ||
		a.target(now.Add(3*time.Second)) != 2 || a.target(now) != 2 {
		t.Fatal("idle, burst or isolation policy")
	}
}

// TestWaylineRetainedSparesPerExit 验证单次冷访问保留 1 条、热点突发最多保留 2 条常备热连接与双时钟校验。
func TestWaylineRetainedSparesPerExit(t *testing.T) {
	p := newSparePool(4)
	defer p.close()
	conns := make(chan net.Conn, 4)
	for i := 0; i < 4; i++ {
		c, _ := pair(t)
		conns <- c
	}
	dial := func(context.Context) (net.Conn, error) { return <-conns, nil }
	waitFor := func(n int) {
		until(t, func() bool { p.mu.Lock(); defer p.mu.Unlock(); return len(p.ready) == n })
	}
	p.fill(dial)
	waitFor(2)
	p.mu.Lock()
	coldRetained := 0
	for _, s := range p.ready {
		if s.retained {
			coldRetained++
		}
	}
	p.mu.Unlock()
	if coldRetained != 1 {
		t.Fatalf("expected 1 retained spare after initial fill, got %d", coldRetained)
	}
	p.fill(dial)
	waitFor(4)
	p.mu.Lock()
	now := time.Now()
	retained := 0
	for _, s := range p.ready {
		s.born = now.Add(-spareLifetime - time.Second)
		if s.fresh(now) {
			retained++
		}
		if s.fresh(s.born.Add(hotLifetime)) || s.fresh(s.born.Add(-time.Second)) {
			t.Error("invalid clock or age accepted")
		}
	}
	p.mu.Unlock()
	if retained != maxRetained || p.take() == nil || p.take() == nil || p.take() != nil {
		t.Fatalf("expected exactly %d retained spares after burst idle, got %d", maxRetained, retained)
	}
}

// TestWaylineBurstBudget 验证全局 200 槽位与单出口 50 上限，且回收零泄露。
func TestWaylineBurstBudget(t *testing.T) {
	if len(spareBudget) != 0 {
		t.Fatal("prior test leaked slots")
	}
	pools := make([]*sparePool, 5)
	for i := range pools {
		pools[i] = newSparePool(100)
		defer pools[i].close()
	}
	now := time.Now()
	for i := 0; i < 100; i++ {
		goal := pools[0].target(now.Add(time.Duration(i) * time.Millisecond))
		if goal > 50 || i == 99 && goal != 50 {
			t.Fatal(goal)
		}
	}
	if pools[0].target(now.Add(4*time.Second)) != 2 {
		t.Fatal("idle")
	}
	conns := make(chan net.Conn, 201)
	for i := 0; i < 201; i++ {
		a, _ := pair(t)
		conns <- a
	}
	dial := func(context.Context) (net.Conn, error) { return <-conns, nil }
	for _, p := range pools[:4] {
		for i := 0; i < 70; i++ {
			p.fill(dial)
			until(t, func() bool { p.mu.Lock(); defer p.mu.Unlock(); return p.dialing == 0 })
		}
		p.mu.Lock()
		size := len(p.ready)
		p.mu.Unlock()
		if size != 50 {
			t.Fatal("per-exit", size)
		}
	}
	pools[4].fill(dial)
	if len(spareBudget) != 200 || len(conns) != 1 {
		t.Fatal("global limit")
	}
	c := pools[0].take()
	if c == nil || len(spareBudget) != 199 {
		t.Fatal("handoff")
	}
	c.Close()
	pools[4].fill(dial)
	until(t, func() bool { return len(conns) == 0 })
	for _, p := range pools {
		p.close()
	}
	until(t, func() bool { return len(spareBudget) == 0 })
}
