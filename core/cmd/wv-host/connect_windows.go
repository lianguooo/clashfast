package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net"
	"os"

	"github.com/metacubex/wireguard-go/ipc/namedpipe"
	"golang.org/x/sys/windows"
)

func connect(ctx context.Context, service bool) (net.Conn, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	owner := user.User.Sid
	// Keep the release channel and hashed owner key identical to dirs.rs
	// and service/src/core/paths.rs. The SID itself never goes on the wire.
	key := sha256.Sum256([]byte(owner.String()))
	channel := "sidecar-release"
	if service {
		channel = "production"
		owner, err = windows.CreateWellKnownSid(windows.WinLocalSystemSid)
		if err != nil {
			return nil, err
		}
	}
	path := fmt.Sprintf(`\\.\pipe\wv-mihomo-%s-%x`, channel, key)
	config := namedpipe.DialConfig{ExpectedOwner: owner}
	conn, err := config.DialContext(ctx, path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return conn, err
}
