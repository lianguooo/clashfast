package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"testing"
)

const (
	good    = `{"version":2,"ready":true,"systemPort":19640,"entries":[{"name":"Tokyo","port":19641,"smartPort":29641}]}`
	request = `{"op":"entriesV2"}`
)

func frame(msg string) *bytes.Buffer {
	var b bytes.Buffer
	_ = binary.Write(&b, binary.LittleEndian, uint32(len(msg)))
	b.WriteString(msg)
	return &b
}

func TestRequestValidationBeforeDial(t *testing.T) {
	for _, input := range []string{
		"", "{}", `{"op":"entries"}`, `{"op":"entriesV2","url":"http://localhost"}`,
		`{"op":"entriesV2","op":"entriesV2"}`, request + "[]", request + strings.Repeat(" ", 128),
	} {
		var out bytes.Buffer
		err := serve(frame(input), &out, func(context.Context, bool) (net.Conn, error) {
			t.Fatal("invalid request reached IPC")
			return nil, nil
		})
		if err != nil || !bytes.Equal(out.Bytes(), frame(offline).Bytes()) {
			t.Fatalf("unexpected result for %q", input)
		}
	}
	if validRequest(bytes.NewReader([]byte{5, 0, 0, 0, 1})) {
		t.Fatal("truncated frame accepted")
	}
	if !validRequest(frame(`{ "op" : "entriesV2" }`)) {
		t.Fatal("valid frame rejected")
	}
}

func TestCatalogValidation(t *testing.T) {
	for _, s := range []string{good, strings.Replace(good, "29641", "null", 1)} {
		if validatedBody := string(validated([]byte(s))); validatedBody != s {
			t.Fatalf("want %s, got %s", s, validatedBody)
		}
	}
	for _, bad := range [][2]string{
		{`"version":2`, `"version":1`}, {`"version":2`, `"version":2,"version":2`},
		{`"ready"`, `"Ready"`}, {"true", "false"}, {"19640", "null"}, {"19641", "65536"}, {"19641", "1023"},
		{"29641", "19640"}, {"29641", "19641"}, {"29641", "18643"}, {"19640", "18644"},
		{"Tokyo", "  "}, {"Tokyo", `bad\rname`}, {"Tokyo", strings.Repeat("🌏", 49)},
		{`,"smartPort":29641`, ""}, {`"port"`, `"secret":"private","port"`},
		{`"entries"`, `"uuid":"private","entries"`},
		{`"systemPort":19640`, `"systemPort":19640,"junk":true`},
	} {
		s := strings.Replace(good, bad[0], bad[1], 1)
		if validated([]byte(s)) != nil {
			t.Fatalf("accepted %s", s)
		}
	}
	var rows []string
	for i := 0; i < 33; i++ {
		rows = append(rows, fmt.Sprintf(`{"name":"n%d","port":%d,"smartPort":null}`, i, i+22000))
	}
	bootstrap := good[:strings.IndexByte(good, '[')]
	if validated([]byte(bootstrap+"["+strings.Join(rows, ",")+"]}")) != nil ||
		validated([]byte(bootstrap+"null}")) != nil || validated([]byte(good+"{}")) != nil {
		t.Fatal("bad envelope accepted")
	}
}

func TestOnlyOneAuthenticatedEndpoint(t *testing.T) {
	for _, which := range []string{"none", "both", "untrusted"} {
		var out bytes.Buffer
		err := serve(frame(request), &out, func(_ context.Context, service bool) (net.Conn, error) {
			if which == "none" {
				return nil, nil
			}
			if which == "untrusted" && service {
				return nil, os.ErrPermission
			}
			local, peer := net.Pipe()
			t.Cleanup(func() { peer.Close() })
			return local, nil
		})
		if err != nil || !bytes.Equal(out.Bytes(), frame(offline).Bytes()) {
			t.Fatalf("failed to block %s", which)
		}
	}
}

func TestReadOnlyLocalController(t *testing.T) {
	for _, tc := range []struct {
		service    bool
		code       int
		body, want string
	}{
		{false, 200, good, good}, {true, 200, good, good}, {true, 403, good, offline},
		{false, 302, good, offline}, {false, 200, good + strings.Repeat(" ", maxCatalog), offline},
		{false, 200, strings.Replace(good, `"port"`, `"token":"private","port"`, 1), offline},
	} {
		var out bytes.Buffer
		seen := make(chan bool, 1)
		err := serve(frame(request), &out, func(_ context.Context, service bool) (net.Conn, error) {
			if service != tc.service {
				return nil, nil
			}
			client, peer := net.Pipe()
			go func() {
				defer peer.Close()
				req, e := http.ReadRequest(bufio.NewReader(peer))
				seen <- e == nil && req.Method == "GET" && req.RequestURI == "/wayline/entriesV2" && req.Host == "localhost"
				fmt.Fprintf(peer, "HTTP/1.1 %d %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", tc.code, http.StatusText(tc.code), len(tc.body), tc.body)
			}()
			return client, nil
		})
		if err != nil || !<-seen || !bytes.Equal(out.Bytes(), frame(tc.want).Bytes()) {
			t.Fatalf("unexpected result for status %d: %s", tc.code, out.String())
		}
	}
}

func TestInstalledExtensionIdentity(t *testing.T) {
	const dir = "../../../chrome/"
	body, err := os.ReadFile(dir + "apps/extension/public/manifest.json")
	if os.IsNotExist(err) {
		t.Skip("extension sources are separate")
	}
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Key string `json:"key"`
	}
	if err = json.Unmarshal(body, &m); err != nil {
		t.Fatal(err)
	}
	key, err := base64.StdEncoding.DecodeString(m.Key)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(key)
	var id strings.Builder
	for _, b := range hash[:16] {
		id.WriteByte('a' + b/16)
		id.WriteByte('a' + b%16)
	}
	if origin != "chrome-extension://"+id.String()+"/" {
		t.Fatal("manifest key mismatch")
	}
	for _, script := range []string{"install.command", "install.ps1"} {
		s, err := os.ReadFile(dir + "install/" + script)
		if err != nil || !strings.Contains(string(s), origin) || !strings.Contains(string(s), "app.wayline.verge.chrome") {
			t.Fatalf("installer mismatch: %s", script)
		}
	}
}
