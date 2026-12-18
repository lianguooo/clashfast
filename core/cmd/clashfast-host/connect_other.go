//go:build !darwin && !windows

package main

import (
	"context"
	"net"
	"os"
)

func connect(context.Context, bool) (net.Conn, error) { return nil, os.ErrInvalid }
