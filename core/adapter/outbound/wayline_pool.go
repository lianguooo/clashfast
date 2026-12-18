// Wayline changes to Xray-core v26.11.9. Mozilla Public License 2.0.
// Single-use, per-outbound REALITY connections. No VLESS target request,
// credentials or application bytes are replayed between connections.
package outbound

import (
	"context"
	"net"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const (
	// 普通突发备用连接的存活时间（覆盖常规浏览短停顿，减少无效重建）
	spareLifetime = 25 * time.Second
	// 活跃出口常备热连接的存活时间（覆盖阅读/AI 思考间隙）
	hotLifetime = 75 * time.Second
	// 活跃空闲自动保活窗口：超过该时长无业务使用（或系统休眠跨时钟）即停止自动续期，避免后台空耗
	keepAliveWindow = 10 * time.Minute
	// 单个活跃出口最多保留的常备热连接数量（支持空闲后双并发首包同时命中热池）
	maxRetained = 2
	// 单出口预热池最大容量
	maxSpares = 50
	// 单个内核实例下所有出口共享的全局预热连接预算上限
	maxTotal = 200
	// 单次触发允许的最大并发补建拨号数
	maxOpening = 4
)

// A token covers one pending dial or ready spare, never the foreground flow.
// All outbound handlers within the single managed core share this budget.
var spareBudget = make(chan struct{}, maxTotal)

// reserveSpare 非阻塞申请一个全局预热预算槽位。
func reserveSpare() bool {
	select {
	case spareBudget <- struct{}{}:
		return true
	default:
		return false
	}
}

// releaseSlot 归还当前备用连接占用的全局预热预算槽位。
func (s *spare) releaseSlot() {
	if s.reserved {
		<-spareBudget
		s.reserved = false
	}
}

type spare struct {
	conn     net.Conn
	born     time.Time
	timer    *time.Timer
	retained bool
	reserved bool
}

type sparePool struct {
	hits      atomic.Uint64
	misses    atomic.Uint64
	mu        sync.Mutex
	ctx       context.Context
	cancel    context.CancelFunc
	limit     int
	dialing   int
	ready     []*spare
	holdUntil time.Time
	lastUse   time.Time
	recent    []time.Time
	hot       bool
	failures  int
	closed    bool
	// 最近一次业务拨号闭包，供活跃空闲窗口内到期自动续建常备连接
	lastDial func(context.Context) (net.Conn, error)
}

// newSparePool 创建受限的单出口预连接池，count 为 0 时禁用。
func newSparePool(count uint32) *sparePool {
	if count == 0 {
		return nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &sparePool{ctx: ctx, cancel: cancel, limit: wvMin(int(count), maxSpares)}
}

// socketUsable 通过非阻塞 MSG_PEEK 检查底层 TCP 连接是否仍存活，绝不消费业务数据，
// 防止将对端已关闭的半开连接交给前台请求。
func socketUsable(c net.Conn) bool {
	raw := c
	if wrapped, ok := raw.(interface{ NetConn() net.Conn }); ok {
		raw = wrapped.NetConn()
	}
	sc, ok := raw.(syscall.Conn)
	if !ok {
		return false
	}
	fd, err := sc.SyscallConn()
	if err != nil {
		return false
	}
	alive := false
	err = fd.Control(func(n uintptr) {
		alive = socketReady(n)
	})
	return err == nil && alive
}

// lifetime 返回当前备用连接的存活上限（常备热连接更长，普通突发连接较短）。
func (s *spare) lifetime() time.Duration {
	if s.retained {
		return hotLifetime
	}
	return spareLifetime
}

// fresh 同时使用墙上时钟与单调时钟校验连接时效，兼容 macOS 休眠与系统时间跳变。
func (s *spare) fresh(now time.Time) bool {
	wall := now.UnixNano() - s.born.UnixNano()
	ttl := s.lifetime()
	return wall >= 0 && wall < int64(ttl) && now.Sub(s.born) < ttl
}

// recentlyActive 判断该出口在活跃保活窗口内是否有过业务访问（同时防休眠时钟跳变）。
func (p *sparePool) recentlyActive(now time.Time) bool {
	if p.lastUse.IsZero() {
		return false
	}
	wall := now.UnixNano() - p.lastUse.UnixNano()
	return wall >= 0 && wall < int64(keepAliveWindow) && now.Sub(p.lastUse) < keepAliveWindow
}

// take 从池中取出一条新鲜且通过底层存活检测的预热连接；无可用连接时立即返回 nil，绝不阻塞前台。
func (p *sparePool) take() net.Conn {
	for {
		p.mu.Lock()
		if p.closed || len(p.ready) == 0 {
			p.mu.Unlock()
			return nil
		}
		s := p.ready[0]
		p.ready = p.ready[1:]
		s.timer.Stop()
		s.releaseSlot()
		p.mu.Unlock()
		if s.fresh(time.Now()) && socketUsable(s.conn) {
			return s.conn
		}
		_ = s.conn.Close()
	}
}

// expire 关闭已到期的备用连接；若这是活跃保活窗口内的最后一条常备热连接，则静默续建 1 条新连接。
func (p *sparePool) expire(s *spare) {
	var renew func(context.Context) (net.Conn, error)
	p.mu.Lock()
	found := false
	for i, item := range p.ready {
		if item == s {
			p.ready = append(p.ready[:i], p.ready[i+1:]...)
			s.releaseSlot()
			found = true
			break
		}
	}
	if !found {
		p.mu.Unlock()
		return
	}
	// 仅在未关闭、无连续失败、处于活跃空闲保活窗口且池内已无剩余常备连接时，静默续建 1 条
	now := time.Now()
	if !p.closed && s.retained && p.failures == 0 && len(p.ready) == 0 && p.dialing == 0 &&
		p.lastDial != nil && !now.Before(p.holdUntil) && p.recentlyActive(now) && reserveSpare() {
		p.dialing++
		renew = p.lastDial
	}
	p.mu.Unlock()
	_ = s.conn.Close()
	if renew != nil {
		go p.open(renew, true)
	}
}

// target 根据近 2 秒内的突发密度动态计算本出口的目标备用连接数。
func (p *sparePool) target(now time.Time) int {
	last := p.lastUse
	p.lastUse = now
	elapsed := now.UnixNano() - last.UnixNano()
	p.hot = !last.IsZero() && elapsed >= 0 && elapsed < int64(2*time.Second) && now.Sub(last) < 2*time.Second
	if !p.hot {
		p.recent = p.recent[:0]
	}
	for len(p.recent) > 0 {
		first := p.recent[0]
		if now.UnixNano()-first.UnixNano() < int64(2*time.Second) && now.Sub(first) < 2*time.Second {
			break
		}
		p.recent = p.recent[1:]
	}
	if len(p.recent) == maxSpares {
		p.recent = p.recent[1:]
	}
	p.recent = append(p.recent, now)
	if !p.hot {
		return wvMin(p.limit, 2)
	}
	return wvMin(p.limit, wvMax(4, len(p.recent)))
}

// fill 仅在真实业务连接建立后异步触发补建；受限流与退避保护，绝不阻塞前台请求。
func (p *sparePool) fill(dial func(context.Context) (net.Conn, error)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	if p.closed || now.Before(p.holdUntil) {
		return
	}
	p.lastDial = dial
	goal := p.target(now)
	for p.dialing < maxOpening && p.dialing+len(p.ready) < goal && reserveSpare() {
		p.dialing++
		go p.open(dial, false)
	}
}

// retainedCap 计算当前出口允许持有的常备热连接上限（热点突发保留 2 条，普通使用保留 1 条）。
func (p *sparePool) retainedCap() int {
	if p.hot {
		return wvMin(p.limit, maxRetained)
	}
	return wvMin(p.limit, 1)
}

// open 异步拨号建立一条预热连接并放入就绪队列；失败时按指数退避抑制重试风暴。
func (p *sparePool) open(dial func(context.Context) (net.Conn, error), forceRetained bool) {
	ctx, cancel := context.WithTimeout(p.ctx, 6*time.Second)
	c, err := dial(ctx)
	expired := ctx.Err() != nil
	cancel()
	p.mu.Lock()
	p.dialing--
	if p.closed || err != nil || expired || c == nil {
		<-spareBudget
		if !p.closed {
			p.failures = wvMin(p.failures+1, 5)
			p.holdUntil = time.Now().Add(time.Second << (p.failures - 1))
		}
		p.mu.Unlock()
		if c != nil {
			_ = c.Close()
		}
		return
	}
	p.failures = 0
	// 统计当前已有的常备连接数，按热度上限决定本条连接是否标记为常备热连接
	retainedCount := 0
	for _, existing := range p.ready {
		if existing.retained {
			retainedCount++
		}
	}
	capRetained := p.retainedCap()
	if forceRetained && capRetained == 0 && p.limit > 0 {
		capRetained = 1
	}
	isRetained := retainedCount < capRetained
	s := &spare{reserved: true, conn: c, born: time.Now(), retained: isRetained}
	s.timer = time.AfterFunc(s.lifetime(), func() { p.expire(s) })
	p.ready = append(p.ready, s)
	p.mu.Unlock()
}

// close 关闭预热池，取消所有进行中拨号并释放全部连接与预算槽位。
func (p *sparePool) close() {
	if p == nil {
		return
	}
	p.mu.Lock()
	p.closed = true
	p.lastDial = nil
	p.cancel()
	items := p.ready
	p.ready = nil
	p.mu.Unlock()
	for _, s := range items {
		s.timer.Stop()
		s.releaseSlot()
		_ = s.conn.Close()
	}
}

func wvMin(a, b int) int {
	if a < b {
		return a
	}
	return b
}
func wvMax(a, b int) int {
	if a > b {
		return a
	}
	return b
}
