//go:build darwin || linux

// Mozilla Public License 2.0
package outbound

import "golang.org/x/sys/unix"

func socketReady(fd uintptr, allowPending bool) bool {
	var b [1]byte
	n, _, err := unix.Recvfrom(int(fd), b[:], unix.MSG_DONTWAIT|unix.MSG_PEEK)
	return err == unix.EAGAIN || allowPending && err == nil && n > 0
}
