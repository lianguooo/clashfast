package main

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPrivateUserSocket(t *testing.T) {
	dir, err := os.MkdirTemp("/private/tmp", "clashfast-host-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(dir)
	path := filepath.Join(dir, "wv-mihomo.sock")
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if conn, err := dialUnix(ctx, path, false); conn != nil || err != nil {
		t.Fatal("absent socket not recognized")
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	conn, err := dialUnix(ctx, path, false)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	if err := os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if conn, err := dialUnix(ctx, path, false); conn != nil || !os.IsPermission(err) {
		t.Fatal("non-private directory accepted")
	}
}
