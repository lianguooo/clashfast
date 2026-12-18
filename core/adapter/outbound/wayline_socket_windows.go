// Mozilla Public License 2.0
package outbound

import (
	"golang.org/x/sys/windows"
	"unsafe"
)

var pollSocket = windows.NewLazySystemDLL("ws2_32.dll").NewProc("WSAPoll")

// Windows Go sockets use overlapped I/O. A synchronous recv could block forever.
func socketReady(fd uintptr, _ bool) bool {
	var item struct {
		socket          uintptr
		events, revents int16
	}
	item.socket = fd
	item.events = 0x0100 // POLLRDNORM
	n, _, _ := pollSocket.Call(uintptr(unsafe.Pointer(&item)), 1, 0)
	return n == 0
}
