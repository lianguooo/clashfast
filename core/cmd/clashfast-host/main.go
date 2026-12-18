// clashfast-host answers a single Chrome sendNativeMessage call. Never proxy arbitrary
// controller requests. In particular, no URL or IPC path comes from Chrome.
package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
	"strconv"
	"time"
)

const (
	origin     = "chrome-extension://anggigndgpchkpchkjolgfpeneenhnlf/"
	maxRequest = 512
	// 128 rows at 640 UTF-8 bytes per label pair, even if each byte is escaped.
	maxCatalog   = 512 << 10
	maxBinding   = 1024
	offlineNodes = `{"version":3,"ready":false,"revision":"","more":false,"nodes":[]}`
	offlineBind  = `{"version":3,"ready":false,"port":null}`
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

type binding struct {
	Mode string `json:"mode"`
	ID   string `json:"id"`
}

type request struct {
	page int32
	bind *binding
}

func readRequest(in io.Reader) (request, bool) {
	var length uint32
	if binary.Read(in, binary.LittleEndian, &length) != nil || length == 0 || length > maxRequest {
		return request{}, false
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(in, body); err != nil {
		return request{}, false
	}
	var op string
	var page *int32
	if exactObject(body, map[string]any{"op": &op, "page": &page}) {
		if op == "nodesV3" && page != nil && *page >= 0 {
			return request{page: *page}, true
		}
		return request{}, false
	}
	var mode string
	var id *string
	if !exactObject(body, map[string]any{"op": &op, "mode": &mode, "id": &id}) ||
		op != "bindV3" || id == nil {
		return request{}, false
	}
	switch mode {
	case "global", "smart":
		if !digest(*id) {
			return request{}, false
		}
	case "system":
		if *id != "" {
			return request{}, false
		}
	default:
		return request{}, false
	}
	return request{bind: &binding{Mode: mode, ID: *id}}, true
}

func (r request) controllerRequest(ctx context.Context) (*http.Request, error) {
	if r.bind == nil {
		return http.NewRequestWithContext(ctx, http.MethodGet,
			"http://localhost/wayline/nodesV3?page="+strconv.FormatInt(int64(r.page), 10), nil)
	}
	// Never forward the browser's raw message or any extra keys.
	body, err := json.Marshal(r.bind)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://localhost/wayline/bindV3", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	return req, nil
}

type connector func(context.Context, bool) (net.Conn, error)

func serve(in io.Reader, out io.Writer, dial connector) error {
	message, ok := readRequest(in)
	if !ok {
		return errors.New("invalid native message")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	reply := discover(ctx, dial, message)
	if reply == nil {
		if message.bind == nil {
			reply = []byte(offlineNodes)
		} else {
			reply = []byte(offlineBind)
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
func discover(ctx context.Context, dial connector, message request) []byte {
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
	req, err := message.controllerRequest(ctx)
	if err != nil {
		return nil
	}
	response, err := transport.RoundTrip(req)
	if err != nil {
		return nil
	}
	defer response.Body.Close()
	limit := int64(maxCatalog)
	if message.bind != nil {
		limit = maxBinding
	}
	media, _, err := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || response.StatusCode != http.StatusOK || response.ContentLength > limit {
		return nil
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil || int64(len(body)) > limit {
		return nil
	}
	if message.bind != nil {
		return validatedBinding(body)
	}
	return validatedNodes(body)
}
