// wv-host answers a single Chrome sendNativeMessage call. Never proxy arbitrary
// controller requests. In particular, no URL or IPC path comes from Chrome.
package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"time"
)

const (
	origin     = "chrome-extension://anggigndgpchkpchkjolgfpeneenhnlf/"
	maxCatalog = 32 << 10
	offline    = `{"version":2,"ready":false,"systemPort":null,"entries":[]}`
)

func main() {
	if len(os.Args) < 2 || os.Args[1] != origin {
		os.Exit(64)
	}
	// A Chrome service worker must not wait forever on a truncated frame.
	timer := time.AfterFunc(3*time.Second, func() { os.Exit(1) })
	defer timer.Stop()
	if serve(os.Stdin, os.Stdout, connect) != nil {
		os.Exit(1)
	}
}

func validRequest(in io.Reader) bool {
	var length uint32
	if binary.Read(in, binary.LittleEndian, &length) != nil || length == 0 || length > 128 {
		return false
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(in, body); err != nil {
		return false
	}
	var compact bytes.Buffer
	return json.Compact(&compact, body) == nil && compact.String() == `{"op":"entriesV2"}`
}

type connector func(context.Context, bool) (net.Conn, error)

func serve(in io.Reader, out io.Writer, dial connector) error {
	reply := []byte(offline)
	if validRequest(in) {
		ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
		defer cancel()
		if body := discover(ctx, dial); body != nil {
			reply = body
		}
	}
	if err := binary.Write(out, binary.LittleEndian, uint32(len(reply))); err != nil {
		return err
	}
	_, err := io.Copy(out, bytes.NewReader(reply))
	return err
}

// A missing IPC endpoint is normal. If both exist during an engine switch,
// or either fails authentication, wait until ownership is unambiguous.
func discover(ctx context.Context, dial connector) []byte {
	var active net.Conn
	for _, service := range []bool{false, true} {
		conn, err := dial(ctx, service)
		if err != nil {
			return nil
		}
		if conn == nil {
			continue
		}
		defer conn.Close()
		if active != nil {
			return nil
		}
		active = conn
	}
	if active == nil {
		return nil
	}
	deadline, ok := ctx.Deadline()
	if !ok || active.SetDeadline(deadline) != nil {
		return nil
	}
	// This transport uses only the already authenticated handle, does not
	// follow redirects and cannot fall back to a TCP dial or system proxy.
	transport := &http.Transport{
		DialContext:        func(context.Context, string, string) (net.Conn, error) { return active, nil },
		DisableCompression: true, DisableKeepAlives: true, MaxResponseHeaderBytes: 8192,
	}
	defer transport.CloseIdleConnections()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost/wayline/entriesV2", nil)
	if err != nil {
		return nil
	}
	response, err := transport.RoundTrip(req)
	if err != nil {
		return nil
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || response.ContentLength > maxCatalog {
		return nil
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxCatalog+1))
	if err != nil || len(body) > maxCatalog {
		return nil
	}
	return validated(body)
}
