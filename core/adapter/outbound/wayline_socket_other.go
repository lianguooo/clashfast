//go:build !darwin && !linux && !windows

package outbound

func socketReady(fd uintptr) bool { return false }
