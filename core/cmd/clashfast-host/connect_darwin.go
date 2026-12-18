package main

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"syscall"

	"golang.org/x/sys/unix"
)

func connect(ctx context.Context, service bool) (net.Conn, error) {
	dir := os.TempDir()
	if service {
		dir = filepath.Join("/var/run/wv-service/users", strconv.Itoa(os.Geteuid()))
	}
	return dialUnix(ctx, filepath.Join(dir, "wv-mihomo.sock"), service)
}

func dialUnix(ctx context.Context, path string, service bool) (net.Conn, error) {
	socket, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	dir, err := os.Lstat(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	uid := uint32(os.Geteuid())
	if !dir.IsDir() || dir.Mode().Perm()&0077 != 0 || dir.Sys().(*syscall.Stat_t).Uid != uid ||
		socket.Mode()&os.ModeSocket == 0 || socket.Sys().(*syscall.Stat_t).Uid != uid ||
		(service && socket.Mode().Perm()&0077 != 0) {
		return nil, os.ErrPermission
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", path)
	if errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.ENOENT) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	raw, err := conn.(*net.UnixConn).SyscallConn()
	verified := false
	if err == nil {
		err = raw.Control(func(fd uintptr) {
			peer, e := unix.GetsockoptXucred(int(fd), unix.SOL_LOCAL, unix.LOCAL_PEERCRED)
			// The service grants the user ownership of its socket, but its
			// serving process runs as root. Sidecars run as the signed-in user.
			verified = e == nil && ((!service && peer.Uid == uid) || (service && peer.Uid == 0))
		})
	}
	if err != nil || !verified {
		conn.Close()
		return nil, os.ErrPermission
	}
	return conn, nil
}
