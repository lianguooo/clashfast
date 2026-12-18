//go:build !darwin && !linux && !windows

package outbound

func socketReady(fd uintptr, _ bool) bool { return false }
