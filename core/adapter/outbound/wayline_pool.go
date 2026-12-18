// Wayline changes to Xray-core v26.11.9. Mozilla Public License 2.0.
// Single-use, per-outbound REALITY connections. No VLESS target request,
// credentials or application bytes are replayed between connections.
package outbound

import (
	"container/list"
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
	// 单次成功后的默认目标。突发按最近两秒真实成功次数扩容，单节点也可使用整个预算。
	baseSpares = 10
	heatWindow = 2 * time.Second
	// 全部出口的在建和就绪总额，前台业务连接不计入。
	maxTotal = 300
	// 单个节点同时建立的备用连接上限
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

// All pools share one short accounting lock. No socket I/O, cancellation or
// dial occurs under it. A donation transfers its existing reservation in the
// same critical section, without taking a second pool lock.
type spareScheduler struct {
	mu       sync.Mutex
	owners   map[*sparePool]struct{} // only pools with ready sockets
	waiters  list.List
	attempts int
	running  bool
}

var spareQueue = spareScheduler{owners: make(map[*sparePool]struct{})}

type sparePool struct {
	*spareScheduler
	hits      atomic.Uint64
	misses    atomic.Uint64
	queued    *list.Element
	goal      int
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
	if count > maxTotal {
		count = maxTotal
	}
	return &sparePool{spareScheduler: &spareQueue, ctx: ctx, cancel: cancel, limit: int(count)}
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
	return inWindow(p.lastUse, now, keepAliveWindow)
}

// unlink detaches a socket under the scheduler lock. The caller owns the
// reservation until it is either released or transferred to a replacement.
func (p *sparePool) unlink(i int) *spare {
	s := p.ready[i]
	s.timer.Stop()
	copy(p.ready[i:], p.ready[i+1:])
	p.ready[len(p.ready)-1] = nil
	p.ready = p.ready[:len(p.ready)-1]
	if len(p.ready) == 0 {
		delete(p.owners, p)
	}
	return s
}

// take never waits for capacity or a dial. Prefer spending shorter-lived
// burst connections before the one or two retained connections.
func (p *sparePool) take() net.Conn {
	for {
		p.mu.Lock()
		if p.closed || len(p.ready) == 0 {
			p.mu.Unlock()
			return nil
		}
		idx := 0
		for i, s := range p.ready {
			if !s.retained {
				idx = i
				break
			}
		}
		s := p.unlink(idx)
		s.releaseSlot()
		p.wake()
		p.mu.Unlock()
		if s.fresh(time.Now()) && socketUsable(s.conn) {
			return s.conn
		}
		_ = s.conn.Close()
	}
}

// Only a final retained socket may renew during the idle window. An expiring
// burst never restarts a ten-connection chain.
func (p *sparePool) expire(s *spare) {
	p.mu.Lock()
	for i, item := range p.ready {
		if item != s {
			continue
		}
		p.unlink(i)
		s.releaseSlot()
		now := time.Now()
		if s.retained && p.failures == 0 && p.dialing+len(p.ready) == 0 && p.recentlyActive(now) && p.lastDial != nil && !now.Before(p.holdUntil) {
			p.goal = 1
			p.enqueue()
		}
		p.wake()
		p.mu.Unlock()
		_ = s.conn.Close()
		return
	}
	p.mu.Unlock()
}

func inWindow(then, now time.Time, window time.Duration) bool {
	diff := now.UnixNano() - then.UnixNano()
	return !then.IsZero() && diff >= 0 && diff < int64(window) && now.Sub(then) >= 0 && now.Sub(then) < window
}

// heat counts only successful business uses. Timer renewals and background
// completions cannot increase the target or the priority of an idle exit.
func (p *sparePool) heat(now time.Time) int {
	for len(p.recent) > 0 && !inWindow(p.recent[0], now, heatWindow) {
		p.recent = p.recent[1:]
	}
	return len(p.recent)
}

func (p *sparePool) target(now time.Time) int {
	p.hot = inWindow(p.lastUse, now, heatWindow)
	p.lastUse = now
	if !p.hot {
		p.recent = p.recent[:0]
	}
	if p.heat(now) == maxTotal {
		p.recent = p.recent[1:]
	}
	p.recent = append(p.recent, now)
	return wvMin(p.limit, wvMax(baseSpares, len(p.recent)))
}

func (p *sparePool) retainedCap() int {
	if p.hot {
		return wvMin(p.limit, maxRetained)
	}
	return 1
}

// fill is called only after the foreground VLESS stream is established.
// Schedule asynchronously even if a full budget needs rebalancing.
func (p *sparePool) fill(dial func(context.Context) (net.Conn, error)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	if p.closed || dial == nil {
		return
	}
	goal := p.target(now)
	if now.Before(p.holdUntil) {
		return
	}
	p.lastDial = dial
	p.goal = goal
	if p.hot {
		// A second use can arrive after the initial ten are already ready.
		// Promote an existing spare rather than opening an eleventh.
		missing := p.retainedCap()
		for _, s := range p.ready {
			if s.retained {
				missing--
			}
		}
		for _, s := range p.ready {
			if missing <= 0 {
				break
			}
			if !s.retained && s.timer.Stop() {
				s.retained = true
				s.timer.Reset(time.Until(s.born.Add(hotLifetime)))
				missing--
			}
		}
	}
	p.enqueue()
	p.wake()
}

func (p *sparePool) wantsSlot() bool {
	return !p.closed && p.lastDial != nil && p.dialing < maxOpening && p.dialing+len(p.ready) < p.goal
}

// Queue only a single entry per pool. On a full budget, one pass attempts
// each waiter and then sleeps until new business or a slot changes state.
func (p *sparePool) enqueue() {
	if p.queued == nil && p.wantsSlot() {
		p.queued = p.waiters.PushBack(p)
	}
}

func (p *sparePool) dequeue() {
	if p.queued != nil {
		p.waiters.Remove(p.queued)
		p.queued = nil
	}
}

func (q *spareScheduler) wake() {
	q.attempts = q.waiters.Len()
	if q.attempts > 0 && !q.running {
		q.running = true
		go q.dispatch()
	}
}

func (q *spareScheduler) dispatch() {
	for {
		q.mu.Lock()
		front := q.waiters.Front()
		if front == nil || q.attempts == 0 {
			q.running = false
			q.mu.Unlock()
			return
		}
		q.attempts--
		p := front.Value.(*sparePool)
		now := time.Now()
		heat := p.heat(now)
		// An old backlog must not recreate an expired burst. A slow first
		// wave may still complete the baseline up to its ordinary lifetime.
		if !p.recentlyActive(now) || now.Before(p.holdUntil) {
			p.goal = 0
		} else if !inWindow(p.lastUse, now, spareLifetime) {
			p.goal = wvMin(p.goal, 1)
		} else {
			p.goal = wvMin(p.goal, wvMax(baseSpares, heat))
		}
		for p.wantsSlot() {
			var victim *spare
			if !reserveSpare() {
				if heat > 0 {
					victim = p.donate(now, heat)
				}
				if victim == nil {
					break
				}
			}
			p.dialing++
			go p.open(p.lastDial, victim)
		}
		if p.wantsSlot() {
			q.waiters.MoveToBack(front)
		} else {
			p.dequeue()
		}
		q.mu.Unlock()
	}
}

// A cold or much larger pool can yield unused sockets to a new exit. Active
// peers with equal shares do not evict one another. Expansion above the
// baseline is weighted by successes per available socket. Compare shares
// after transfer so two equally busy exits converge rather than oscillate.
func (p *sparePool) donate(now time.Time, heat int) *spare {
	have := len(p.ready) + p.dialing
	var donor *sparePool
	bestHeat := maxTotal + 1
	bestSize := 0
	bestRank := 3
	var index int
	for other := range p.owners {
		if other == p {
			continue
		}
		size := len(other.ready)
		demand := other.heat(now)
		if demand > 0 {
			if have < baseSpares {
				if size <= have+1 {
					continue
				}
			} else if size <= baseSpares || demand*(have+1) > heat*(size-1) {
				continue
			}
		}
		// Prefer ordinary spares. Never displace an active peer's last
		// retained socket. Only entirely idle exits may yield their last
		// one, and only to bootstrap a node with nothing ready or pending.
		idx := -1
		for i, s := range other.ready {
			if !s.retained {
				idx = i
				break
			}
		}
		rank := 0
		if idx < 0 {
			if demand != 0 || (size == 1 && have != 0) {
				continue
			}
			idx = 0
			rank = 1
			if size == 1 {
				rank = 2
			}
		}
		if rank > bestRank {
			continue
		}
		if rank == bestRank {
			load, bestLoad := demand*bestSize, bestHeat*size
			if load > bestLoad || (load == bestLoad && (size < bestSize || (size == bestSize && !other.lastUse.Before(donor.lastUse)))) {
				continue
			}
		}
		donor, index, bestRank, bestHeat, bestSize = other, idx, rank, demand, size
	}
	if donor == nil {
		return nil
	}
	s := donor.unlink(index)
	s.reserved = false // the recipient's pending dial inherits this token
	// A completion belonging to the old burst cannot reclaim what it gave.
	donor.goal = wvMin(donor.goal, len(donor.ready)+donor.dialing)
	donor.dequeue()
	return s
}

func (p *sparePool) open(dial func(context.Context) (net.Conn, error), victim *spare) {
	if victim != nil {
		_ = victim.conn.Close()
	}
	ctx, cancel := context.WithTimeout(p.ctx, 6*time.Second)
	var c net.Conn
	err := ctx.Err()
	if err == nil {
		c, err = dial(ctx)
		if err == nil {
			err = ctx.Err()
		}
	}
	cancel()
	p.mu.Lock()
	p.dialing--
	now := time.Now()
	if p.closed || err != nil || c == nil {
		<-spareBudget
		if !p.closed {
			p.failures = wvMin(p.failures+1, 5)
			p.holdUntil = now.Add(time.Second << (p.failures - 1))
			p.goal = 0
			p.dequeue()
		}
		p.wake()
		p.mu.Unlock()
		if c != nil {
			_ = c.Close()
		}
		return
	}
	if !now.Before(p.holdUntil) {
		p.failures = 0
	}
	retained := 0
	for _, s := range p.ready {
		if s.retained {
			retained++
		}
	}
	s := &spare{reserved: true, conn: c, born: now, retained: retained < p.retainedCap()}
	s.timer = time.AfterFunc(s.lifetime(), func() { p.expire(s) })
	p.ready = append(p.ready, s)
	p.owners[p] = struct{}{}
	p.enqueue()
	p.wake()
	p.mu.Unlock()
}

func (p *sparePool) close() {
	if p == nil {
		return
	}
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	p.lastDial = nil
	p.goal = 0
	p.dequeue()
	delete(p.owners, p)
	items := p.ready
	p.ready = nil
	for _, s := range items {
		s.timer.Stop()
		s.releaseSlot()
	}
	p.wake()
	p.mu.Unlock()
	p.cancel()
	for _, s := range items {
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

// PreconnectStats reports a single outbound's ready and in-flight spares.
// Hits and misses count foreground acquisitions, not successful requests.
type PreconnectStats struct {
	Ready, Dialing int
	Hits, Misses   uint64
}

// SnapshotPreconnect reads existing pools without triggering lazy creation.
// Each output position corresponds to the input node, including empty rows
// for nil, unused and retired nodes. The single lock excludes budget transfers.
func SnapshotPreconnect(nodes []*Vless) (capacity int, rows []PreconnectStats) {
	rows = make([]PreconnectStats, len(nodes))
	spareQueue.mu.Lock()
	defer spareQueue.mu.Unlock()
	for i, node := range nodes {
		if node == nil {
			continue
		}
		p := node.warm.Load()
		if p == nil || p.closed {
			continue
		}
		rows[i] = PreconnectStats{
			Ready:   len(p.ready),
			Dialing: p.dialing,
			Hits:    p.hits.Load(),
			Misses:  p.misses.Load(),
		}
	}
	return maxTotal, rows
}
