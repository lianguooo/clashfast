// Wayline changes to Xray-core v26.11.9. Mozilla Public License 2.0.
// Single-use, per-outbound connections. No target request,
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
	// 在到期前尝试预拨，只有真实成功才替换旧连接。
	refreshLead = 3 * time.Second
	// 活跃空闲自动保活窗口：超过该时长无业务使用（或系统休眠跨时钟）即停止自动续期，避免后台空耗
	keepAliveWindow = 10 * time.Minute
	// 最近 10 分钟被明确选择或有真实业务成功的出口保持 20 条常备；超出部分随 2 秒热度扩缩。
	baseSpares = 20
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
	conn      net.Conn
	born      time.Time
	renewAt   time.Time
	timer     *time.Timer
	refresh   *time.Timer
	replacing bool
	retained  bool
	reserved  bool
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
	hits          atomic.Uint64
	misses        atomic.Uint64
	queued        *list.Element
	goal          int
	ctx           context.Context
	cancel        context.CancelFunc
	limit         int
	dialing       int
	replacing     int // subset of dialing whose original socket is still ready
	refreshPaused bool
	ready         []*spare
	holdUntil     time.Time
	lastUse       time.Time
	recent        []time.Time
	canBorrow     bool
	idleTimer     *time.Timer
	failures      int
	closed        bool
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
	// TLS session tickets may be pending after a handshake. A plain TCP
	// spare must still be silent before the client sends its first request.
	wrapped, allowPending := raw.(interface{ NetConn() net.Conn })
	if allowPending {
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
		alive = socketReady(n, allowPending)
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
	p.stopTimers(s)
	copy(p.ready[i:], p.ready[i+1:])
	p.ready[len(p.ready)-1] = nil
	p.ready = p.ready[:len(p.ready)-1]
	if len(p.ready) == 0 {
		delete(p.owners, p)
	}
	return s
}

func (p *sparePool) stopTimers(s *spare) {
	s.timer.Stop()
	if s.refresh != nil {
		s.refresh.Stop()
	}
	if s.replacing {
		s.replacing = false
		p.replacing--
	}
}

// A refresh in progress consumes a real slot but cannot cover a separate
// missing connection until the old socket is taken or expires.
func (p *sparePool) inventory() int {
	return len(p.ready) + p.dialing - p.replacing
}

// take never waits for capacity or a dial. Prefer spending shorter-lived
// burst connections before retained connections. Bound the probe loop to
// the original inventory even if an asynchronous refill keeps arriving.
func (p *sparePool) take() net.Conn {
	remaining := -1
	for {
		p.mu.Lock()
		if remaining < 0 {
			remaining = len(p.ready)
		}
		if p.closed || len(p.ready) == 0 || remaining == 0 {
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
		remaining--
		s.releaseSlot()
		p.maintain(time.Now())
		p.wake()
		p.mu.Unlock()
		if s.fresh(time.Now()) && socketUsable(s.conn) {
			return s.conn
		}
		_ = s.conn.Close()
	}
}

// Release the expired slot first. Baseline maintenance may use free capacity
// only; it cannot borrow from a peer or renew the short-lived burst surplus.
func (p *sparePool) expire(s *spare) {
	p.mu.Lock()
	for i, item := range p.ready {
		if item != s {
			continue
		}
		p.unlink(i)
		s.releaseSlot()
		now := time.Now()
		// A burst can overlap a rotation when the budget is exhausted.
		// Preserve staggered retention instead of letting the entire burst
		// expire at once. The promoted socket keeps its original birth time.
		if s.retained && len(p.ready) >= p.retainedCap() && p.recentlyActive(now) {
			for _, candidate := range p.ready {
				if !candidate.retained && candidate.fresh(now) && candidate.timer.Stop() {
					p.arm(candidate, true)
					break
				}
			}
		}
		p.maintain(now)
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
	if !inWindow(p.lastUse, now, heatWindow) {
		p.recent = p.recent[:0]
	}
	p.lastUse = now
	if p.heat(now) == maxTotal {
		p.recent = p.recent[1:]
	}
	p.recent = append(p.recent, now)
	return wvMin(p.limit, wvMax(baseSpares, len(p.recent)))
}

func (p *sparePool) retainedCap() int {
	return wvMin(p.limit, baseSpares)
}

// Fit each new retained connection into the latest free one-second slot
// before its hard lifetime. The first wave rolls over between seconds 56 and
// 75, then each staggered replacement can normally live the entire 75s.
func (p *sparePool) renewalTime(now time.Time) time.Time {
	latest := now.Add(hotLifetime)
	var booked [baseSpares]bool
	for _, s := range p.ready {
		if !s.retained {
			continue
		}
		i := int(latest.Sub(s.renewAt).Round(time.Second) / time.Second)
		if i >= 0 && i < len(booked) {
			booked[i] = true
		}
	}
	for i, busy := range booked {
		if !busy {
			return latest.Add(-time.Duration(i) * time.Second)
		}
	}
	return latest
}

func (p *sparePool) arm(s *spare, retained bool) {
	s.renewAt = s.born.Add(spareLifetime)
	if retained {
		s.renewAt = p.renewalTime(s.born)
		s.refresh = time.AfterFunc(time.Until(s.renewAt)-refreshLead, func() { p.refresh(s) })
	}
	s.retained = retained
	s.timer = time.AfterFunc(time.Until(s.renewAt), func() { p.expire(s) })
}

// Try once using only free headroom. The original hard expiry stays armed
// through the handshake. A full budget simply uses normal expiry and refill.
func (p *sparePool) refresh(old *spare) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	if p.closed || !old.reserved || old.replacing || p.refreshPaused || p.failures != 0 ||
		p.lastDial == nil || !p.recentlyActive(now) || now.Before(p.holdUntil) || !now.Before(old.renewAt) ||
		p.dialing >= maxOpening || p.waiters.Len() != 0 || !reserveSpare() {
		return
	}
	old.replacing = true
	p.replacing++
	p.dialing++
	go p.open(p.ctx, p.lastDial, nil, old)
}

// Ensure a baseline without increasing the heat or starting a second
// speculative transfer. A failed wave needs a fresh business success.
func (p *sparePool) maintain(now time.Time) {
	if p.closed || p.lastDial == nil || p.failures != 0 || now.Before(p.holdUntil) || !p.recentlyActive(now) {
		return
	}
	if p.inventory() < p.retainedCap() {
		p.goal = wvMax(p.goal, p.retainedCap())
		p.enqueue()
	}
}

// fill is called only after the foreground stream is established.
// Schedule asynchronously even if a full budget needs rebalancing.
func (p *sparePool) fill(dial func(context.Context) (net.Conn, error)) {
	p.activate(dial, true)
}

// An explicit selection primes the baseline but is not a business hit,
// cannot inflate recent demand and cannot evict another active exit.
func (p *sparePool) activate(dial func(context.Context) (net.Conn, error), business bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	if p.closed || dial == nil {
		return
	}
	goal := p.retainedCap()
	if business {
		goal = p.target(now)
	} else {
		p.lastUse = now
		goal = wvMax(goal, p.heat(now))
	}
	if p.idleTimer == nil {
		p.idleTimer = time.AfterFunc(keepAliveWindow, p.checkIdle)
	}
	if now.Before(p.holdUntil) {
		return
	}
	if p.ctx == nil {
		p.ctx, p.cancel = context.WithCancel(context.Background())
	}
	p.lastDial = dial
	p.goal = goal
	p.canBorrow = business && p.inventory() < goal
	p.enqueue()
	p.wake()
}

func (p *sparePool) wantsSlot() bool {
	return !p.closed && p.lastDial != nil && p.dialing < maxOpening && p.inventory() < p.goal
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
		// A queued request can finish the baseline throughout the active
		// window. Only fresh foreground demand can borrow or grow a burst.
		if !p.recentlyActive(now) || now.Before(p.holdUntil) {
			p.goal = 0
		} else {
			p.goal = wvMin(p.goal, wvMax(baseSpares, heat))
		}
		for p.wantsSlot() {
			var victim *spare
			if !reserveSpare() {
				if heat > 0 && p.canBorrow {
					victim = p.donate(now, heat)
				}
				if victim == nil {
					break
				}
			}
			p.dialing++
			go p.open(p.ctx, p.lastDial, victim, nil)
		}
		if p.inventory() >= p.goal {
			p.canBorrow = false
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
	have := p.inventory()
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
			if size == 1 && (demand != 0 || have != 0) {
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
	// Return to the queue for unused capacity, never for another transfer.
	// A new foreground success is required to borrow again.
	donor.canBorrow = false
	donor.goal = 0
	donor.dequeue()
	donor.maintain(now)
	return s
}

func (p *sparePool) open(generation context.Context, dial func(context.Context) (net.Conn, error), victim, replacement *spare) {
	if victim != nil {
		_ = victim.conn.Close()
	}
	ctx, cancel := context.WithTimeout(generation, 6*time.Second)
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
	replace := replacement != nil && replacement.replacing
	if replace {
		replacement.replacing = false
		p.replacing--
	}
	now := time.Now()
	if p.closed || generation != p.ctx || err != nil || c == nil {
		<-spareBudget
		if generation != p.ctx {
			// An idle-window cancellation must not penalize a reactivated pool.
			p.enqueue()
		} else if replacement != nil {
			// Keep the old socket until expiry. If it was already consumed or
			// expired, retry as a regular refill. Normal failures back off.
			p.refreshPaused = true
			p.maintain(now)
		} else if !p.closed {
			p.failures = wvMin(p.failures+1, 5)
			p.holdUntil = now.Add(time.Second << (p.failures - 1))
			p.goal = 0
			p.canBorrow = false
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
		if replacement == nil {
			p.refreshPaused = false
		}
	}
	var replaced net.Conn
	if replace {
		// A handoff, expiry or donation clears replacing before releasing
		// the lock. Only a socket still owned by this pool may be closed.
		for i, s := range p.ready {
			if s == replacement {
				p.unlink(i)
				s.releaseSlot()
				replaced = s.conn
				break
			}
		}
	}
	retained := 0
	for _, s := range p.ready {
		if s.retained {
			retained++
		}
	}
	s := &spare{reserved: true, conn: c, born: now}
	p.arm(s, retained < p.retainedCap())
	p.ready = append(p.ready, s)
	p.owners[p] = struct{}{}
	p.enqueue()
	p.wake()
	p.mu.Unlock()
	if replaced != nil {
		_ = replaced.Close()
	}
}

// The timer advances on actual use or explicit selection. Idle expiry, unlike
// retirement on a config change, is reversible. Both paths cancel pending work.
func (p *sparePool) checkIdle() {
	p.mu.Lock()
	if p.closed || p.idleTimer == nil {
		p.mu.Unlock()
		return
	}
	now := time.Now()
	if p.recentlyActive(now) {
		p.idleTimer.Reset(keepAliveWindow - now.Sub(p.lastUse))
		p.mu.Unlock()
		return
	}
	p.drainLocked()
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
	p.drainLocked()
}

// drainLocked releases the scheduler lock before cancellation and socket I/O.
func (p *sparePool) drainLocked() {
	if p.idleTimer != nil {
		p.idleTimer.Stop()
		p.idleTimer = nil
	}
	cancel := p.cancel
	p.ctx, p.cancel = nil, nil
	p.lastDial = nil
	p.goal = 0
	p.canBorrow = false
	p.lastUse = time.Time{}
	p.recent = nil
	p.holdUntil = time.Time{}
	p.failures = 0
	p.refreshPaused = false
	p.dequeue()
	delete(p.owners, p)
	items := p.ready
	p.ready = nil
	for _, s := range items {
		p.stopTimers(s)
		s.releaseSlot()
	}
	p.wake()
	p.mu.Unlock()
	if cancel != nil {
		cancel()
	}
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
func SnapshotPreconnect(nodes []*WarmNode) (capacity int, rows []PreconnectStats) {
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
