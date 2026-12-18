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

type wrappedSpare struct{ net.Conn }

func (c wrappedSpare) NetConn() net.Conn { return c.Conn }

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
			if socketUsable(a) {
				t.Fatal("unsolicited plaintext accepted on raw spare")
			}
			s.conn = wrappedSpare{a}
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
	a, b := newSparePool(maxTotal), newSparePool(maxTotal)
	defer a.close()
	defer b.close()
	now := time.Now()
	for i := 1; i <= 400; i++ {
		want := wvMin(300, wvMax(20, i))
		if n := a.target(now.Add(time.Duration(i) * time.Millisecond)); n != want {
			t.Fatal("incorrect moving target", i, n)
		}
	}
	if b.target(now) != 20 || a.target(now.Add(3*time.Second)) != 20 || a.target(now) != 20 {
		t.Fatal("idle, burst or isolation policy")
	}
}

// A real local socket handoff replenishes the baseline without waiting for
// another business success. The handed-off connection is no longer pool-owned.
func TestWaylineRetainedSparesPerExit(t *testing.T) {
	p := newSparePool(maxTotal)
	defer stopPools(t, p)
	conns := make(chan net.Conn, 21)
	for i := 0; i < 21; i++ {
		c, _ := pair(t)
		conns <- c
	}
	p.fill(func(ctx context.Context) (net.Conn, error) {
		select {
		case c := <-conns:
			return c, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	})
	waitSize(t, p, 20)
	p.mu.Lock()
	now := time.Now()
	for _, s := range p.ready {
		s.born = now.Add(-spareLifetime - time.Second)
		if !s.retained || !s.fresh(now) || s.fresh(s.born.Add(hotLifetime)) || s.fresh(s.born.Add(-time.Second)) {
			t.Error("invalid baseline age, retention or clock check")
		}
	}
	p.mu.Unlock()
	c := p.take()
	if c == nil {
		t.Fatal("missing retained connection")
	}
	defer c.Close()
	waitSize(t, p, 20)
	p.close()
	if !socketUsable(c) || len(conns) != 0 {
		t.Fatal("handed-off connection was closed or not replenished")
	}
}

func TestWaylineTakeDuringRefresh(t *testing.T) {
	p := newSparePool(1)
	defer stopPools(t, p)
	a, _ := pair(t)
	b, _ := pair(t)
	sockets := make(chan net.Conn, 1)
	sockets <- a
	var calls atomic.Int32
	p.fill(func(ctx context.Context) (net.Conn, error) {
		calls.Add(1)
		select {
		case c := <-sockets:
			return c, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	})
	waitSize(t, p, 1)
	p.mu.Lock()
	old := p.ready[0]
	p.mu.Unlock()
	p.refresh(old)
	until(t, func() bool { return calls.Load() == 2 })
	if len(spareBudget) != 2 {
		t.Fatal("replacement was not charged")
	}
	c := p.take()
	if c != a || len(spareBudget) != 1 {
		t.Fatal("original unavailable during advance refresh")
	}
	defer c.Close()
	sockets <- b
	waitSize(t, p, 1)
	p.close()
	if !socketUsable(c) || calls.Load() != 2 {
		t.Fatal("late callback closed a handed-off socket or duplicated a dial")
	}
}
